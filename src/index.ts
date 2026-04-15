#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const AUTH_URL = "https://api.sherweb.com/auth/oidc/connect/token";
const DISTRIBUTOR_BASE = "https://api.sherweb.com/distributor/v1";
const SERVICE_PROVIDER_BASE = "https://api.sherweb.com/service-provider/v1";

function getCredentials() {
  const clientId = process.env.SHERWEB_CLIENT_ID;
  const clientSecret = process.env.SHERWEB_CLIENT_SECRET;
  const subscriptionKey = process.env.SHERWEB_SUBSCRIPTION_KEY;
  if (!clientId || !clientSecret || !subscriptionKey) {
    throw new Error(
      "SHERWEB_CLIENT_ID, SHERWEB_CLIENT_SECRET, and SHERWEB_SUBSCRIPTION_KEY must be set."
    );
  }
  return { clientId, clientSecret, subscriptionKey };
}

// ---------------------------------------------------------------------------
// Token cache — one cached token per scope
// ---------------------------------------------------------------------------

type TokenEntry = { accessToken: string; expiresAt: number };
const tokenCache = new Map<string, TokenEntry>();

async function getAccessToken(scope: "distributor" | "service-provider"): Promise<string> {
  const cached = tokenCache.get(scope);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.accessToken;
  }

  const { clientId, clientSecret, subscriptionKey } = getCredentials();

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope,
    grant_type: "client_credentials",
  });

  const response = await fetch(AUTH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Ocp-Apim-Subscription-Key": subscriptionKey,
    },
    body: body.toString(),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Sherweb auth error ${response.status}: ${text}`);
  }

  const json = (await response.json()) as {
    access_token: string;
    expires_in: number;
    token_type: string;
  };

  // Refresh 60 s before actual expiry to avoid races
  const expiresAt = Date.now() + (json.expires_in - 60) * 1000;
  tokenCache.set(scope, { accessToken: json.access_token, expiresAt });
  return json.access_token;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

async function sherwebFetch(
  scope: "distributor" | "service-provider",
  baseUrl: string,
  path: string,
  params?: Record<string, string>,
  options?: { method?: string; body?: unknown; acceptLanguage?: string }
): Promise<unknown> {
  const { subscriptionKey } = getCredentials();
  const accessToken = await getAccessToken(scope);

  const url = new URL(`${baseUrl}${path}`);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Ocp-Apim-Subscription-Key": subscriptionKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (options?.acceptLanguage) {
    headers["Accept-Language"] = options.acceptLanguage;
  }

  const response = await fetch(url.toString(), {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Sherweb API error ${response.status} ${response.statusText}: ${text}`
    );
  }

  // 204 No Content
  if (response.status === 204) return null;
  return response.json();
}

function distributorFetch(
  path: string,
  params?: Record<string, string>,
  options?: { acceptLanguage?: string }
): Promise<unknown> {
  return sherwebFetch("distributor", DISTRIBUTOR_BASE, path, params, options);
}

function serviceProviderFetch(
  path: string,
  params?: Record<string, string>,
  options?: { method?: string; body?: unknown }
): Promise<unknown> {
  return sherwebFetch("service-provider", SERVICE_PROVIDER_BASE, path, params, options);
}

// ---------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: "sherweb-mcp",
  version: "0.1.0",
});

// ===========================================================================
// Distributor API
// ===========================================================================

// ---- get_payable_charges ---------------------------------------------------

server.tool(
  "get_payable_charges",
  `GET /distributor/v1/billing/payable-charges
Get payable charges (amounts owed to Sherweb) for a specific billing period.
Includes recurring, usage, and setup charges.

Each charge contains:
  - productId, productName, sku, chargeId, chargeName
  - chargeType: Setup | Recurring | Usage | Unknown
  - billingCycleType: OneTime | Monthly | Yearly
  - periodFrom, periodTo, quantity
  - listPrice, netPrice, netPriceProrated, subTotal
  - deductions[], fees[], taxes[], invoice, tags[]
  - isBilled, isProratable`,
  {
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("Billing period date (yyyy-MM-dd UTC). Defaults to today."),
    acceptLanguage: z
      .string()
      .optional()
      .describe("RFC 7231 language/culture code for localized response (e.g. en-US, fr-CA)."),
  },
  async ({ date, acceptLanguage }) => {
    const params: Record<string, string> = {};
    if (date) params.date = date;
    const data = await distributorFetch("/billing/payable-charges", params, { acceptLanguage });
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ===========================================================================
// Service Provider API
// ===========================================================================

// ---- list_customers --------------------------------------------------------

server.tool(
  "list_customers",
  `GET /service-provider/v1/customers
List all customers under your service-provider account.

Each record includes customer ID and identifying details.
The customerId returned here is required by all other service-provider endpoints.`,
  {},
  async () => {
    const data = await serviceProviderFetch("/customers");
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ---- list_subscriptions ----------------------------------------------------

server.tool(
  "list_subscriptions",
  `GET /service-provider/v1/billing/subscriptions
List all active subscriptions for a specific customer.

Returns subscription details including products, quantities, pricing, and billing cycle.
Use create_subscription_amendment to modify quantities.`,
  {
    customerId: z
      .string()
      .describe("Customer ID — obtain from list_customers"),
  },
  async ({ customerId }) => {
    const data = await serviceProviderFetch("/billing/subscriptions", { customerId });
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ---- create_subscription_amendment -----------------------------------------

server.tool(
  "create_subscription_amendment",
  `POST /service-provider/v1/billing/subscriptions/amendments
Create a subscription amendment to add, remove, or change product quantities for a customer.

Returns a subscriptionsAmendmentId. Use get_amendment_status to poll for completion.
Amendment processing is asynchronous — check status before assuming success.`,
  {
    customerId: z
      .string()
      .describe("Customer ID — obtain from list_customers"),
    amendmentDetails: z
      .record(z.unknown())
      .describe(
        "Amendment payload as defined by the Sherweb API (product changes, quantities, etc.)"
      ),
  },
  async ({ customerId, amendmentDetails }) => {
    const data = await serviceProviderFetch(
      "/billing/subscriptions/amendments",
      { customerId },
      { method: "POST", body: amendmentDetails }
    );
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ---- get_amendment_status --------------------------------------------------

server.tool(
  "get_amendment_status",
  `GET /service-provider/v1/billing/subscriptions/amendments/{subscriptionsAmendmentId}/status
Check the processing status of a previously submitted subscription amendment.

Poll this after create_subscription_amendment until the status indicates completion or failure.`,
  {
    subscriptionsAmendmentId: z
      .string()
      .describe("Amendment ID returned by create_subscription_amendment"),
  },
  async ({ subscriptionsAmendmentId }) => {
    const data = await serviceProviderFetch(
      `/billing/subscriptions/amendments/${encodeURIComponent(subscriptionsAmendmentId)}/status`
    );
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ---- get_receivable_charges ------------------------------------------------

server.tool(
  "get_receivable_charges",
  `GET /service-provider/v1/billing/receivable-charges
Get receivable charges (amounts owed by a customer to you) for a specific billing period.
Includes recurring, usage, and setup charges.

Each charge contains product details, pricing, deductions, fees, taxes, and invoice metadata.`,
  {
    customerId: z
      .string()
      .describe("Customer ID — obtain from list_customers"),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("Billing period date (yyyy-MM-dd UTC). Defaults to today."),
  },
  async ({ customerId, date }) => {
    const params: Record<string, string> = { customerId };
    if (date) params.date = date;
    const data = await serviceProviderFetch("/billing/receivable-charges", params);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Sherweb MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
