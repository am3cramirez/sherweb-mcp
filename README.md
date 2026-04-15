# sherweb-mcp

An MCP (Model Context Protocol) server for the [Sherweb Partner API](https://developers.sherweb.com/apis), covering billing, subscriptions, and customer management.

Created by **Juan Carlos Ramirez**.

## Tools

| Tool | Description |
|------|-------------|
| `list_customers` | List all customers under your service-provider account — returns the `customerId` required by all other service-provider tools |
| `list_subscriptions` | List active subscriptions for a customer (products, quantities, pricing, billing cycle) |
| `create_subscription_amendment` | Submit an amendment to add, remove, or change product quantities for a customer — returns an amendment ID for status polling |
| `get_amendment_status` | Poll the processing status of a previously submitted subscription amendment |
| `get_receivable_charges` | Get charges a customer owes you for a billing period (recurring, usage, and setup charges with full pricing breakdown) |
| `get_payable_charges` | Get charges you owe Sherweb for a billing period (distributor-scope billing data) |

## Prerequisites

- Node.js 18+
- Sherweb partner account with API access enabled
- Three credentials from the Sherweb Partner Portal (`cumulus.sherweb.com` → Security > APIs):
  - **Client ID**
  - **Client Secret**
  - **Subscription Key**

## Setup

### 1. Get API credentials

In the Sherweb Partner Portal at `cumulus.sherweb.com`:

**Security > APIs > Create API Key**

You will receive a **Client ID**, **Client Secret**, and **Subscription Key**.

### 2. Install and build

```bash
npm install
npm run build
```

## Usage with Claude Code (CLI)

Install directly with a single command — credentials are stored in the MCP config so no shell environment setup is needed:

```bash
claude mcp add sherweb \
  -e SHERWEB_CLIENT_ID=your_client_id \
  -e SHERWEB_CLIENT_SECRET=your_client_secret \
  -e SHERWEB_SUBSCRIPTION_KEY=your_subscription_key \
  -- node /path/to/sherweb-mcp/dist/index.js
```

To verify it was added:

```bash
claude mcp list
```

## Usage with Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "sherweb": {
      "command": "node",
      "args": ["/path/to/sherweb-mcp/dist/index.js"],
      "env": {
        "SHERWEB_CLIENT_ID": "your_client_id",
        "SHERWEB_CLIENT_SECRET": "your_client_secret",
        "SHERWEB_SUBSCRIPTION_KEY": "your_subscription_key"
      }
    }
  }
}
```

## Authentication

The server uses OAuth 2.0 client credentials flow. Tokens are fetched automatically and cached in memory with auto-refresh 60 seconds before expiry. Separate tokens are managed for the `distributor` and `service-provider` scopes — no manual token handling required.

## Development

```bash
npm run dev   # run with tsx (no build step needed)
npm run build # compile to dist/
```

## API Rate Limits

- 3 concurrent requests per API
- 100 requests per minute per API
- 10,000 requests per day per API

## License

MIT
