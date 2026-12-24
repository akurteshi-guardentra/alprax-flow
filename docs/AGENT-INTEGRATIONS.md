# Agent integrations

The `mcp` Supabase function is an OAuth-protected MCP server with three read-only tools: `get_profile`, `list_contacts` and `list_transactions`. It is ordinary source in `supabase/functions/mcp/`, built on the official `@modelcontextprotocol/sdk`. Each call runs with the verified caller's own token, so row-level security applies. There is no payment, send or delete tool.

The function accepts only access tokens that Supabase Auth issued to an OAuth client the user approved. Ordinary app session tokens are refused.

The Contacts page also registers the browser-local `read_visible_contacts` tool while it is open. It exposes only the contacts shown on screen and is separate from the server.

## Activate

1. In the Supabase dashboard, enable the OAuth server and set its authorization path to `/oauth/consent` on the site URL that hosts the app. The project must use asymmetric JWT signing keys.
2. Add `<site URL>/oauth/consent` to the Auth redirect allow-list. It is used when someone confirms a new account during approval.
3. Deploy the function: `supabase functions deploy mcp --project-ref <ref> --no-verify-jwt`. The function verifies the token itself.
4. In an MCP client, use `https://<ref>.supabase.co/functions/v1/mcp`, sign in and approve.

The approval page moved from `/.lovable/oauth/consent`. Remove the old path from the hosted Supabase settings.

## Verification boundary

Tests cover token checks, OAuth discovery and all three tools with a synthetic signing key and database client. Approval and real record reads against a hosted project are not verified.
