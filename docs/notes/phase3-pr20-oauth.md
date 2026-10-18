# Phase 3 · PR 20 · "Sign in with Synapse" (OAuth for MCP) and tool annotations

Claude's connector directory requires OAuth 2.0 for services that sign users in. Every tool also needs a `title` and a `readOnlyHint` or `destructiveHint`. With this PR Synapse meets both. Users connect from claude.ai, Claude Desktop, Cowork or Claude Code by pasting the URL and clicking **Allow**, with no token to copy.

## Flow (verified with the official MCP SDK client and a real browser)

1. **Discovery.** A client calls `POST /api/v1/mcp` without a token and gets a `401` with `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource", scope="synapse:read"`.
2. **Metadata.**
   - **Protected resource** (RFC 9728): `resource` = `<web>/api/v1/mcp`, `authorization_servers` = `[<web>]`.
   - **Authorization server** (RFC 8414) at `<web>/.well-known/oauth-authorization-server`: S256 PKCE, public clients (`none`), code + refresh grants.
   - The web app rewrites both `/.well-known/*` documents to the API.
3. **Dynamic client registration** (RFC 7591) at `/api/v1/oauth/register`. Redirect URIs must be HTTPS, or HTTP on loopback only, with no fragment.
4. **Consent page** at `<web>/oauth/authorize`:
   - **Header:** shows the app's name and the host the user returns to.
   - **Workspace picker:** shown when the user is in more than one workspace.
   - **Permissions:** what the app can do (read the code graph and the why) and can't do (change anything, see other workspaces).
   - **Signed-out users:** sign in with email (`?next=`) or GitHub (the return path is kept in session storage).
   - **Allow:** issues a one-time code (10 minutes, hash stored).
   - **Cancel:** returns `error=access_denied`.
5. **Token** at `/api/v1/oauth/token` (form-encoded, `Cache-Control: no-store`):
   - **Code exchange:** needs the PKCE verifier. Codes are single-use, claimed atomically, and burned on a failed exchange.
   - **Tokens issued:** access `syn_oat_…` (1 h) and refresh `syn_ort_…` (30 days).
   - **Refresh:** rotates both tokens, and the old ones stop working.
   - **Errors:** RFC 6749 bodies (`invalid_grant`, …).
6. **Redirect matching:** exact, except loopback, which ignores the port (RFC 8252). Claude Code uses a new port on every session.
7. **Settings → AI agents → Connected apps** lists connections (app, connected, last used) and lets users disconnect, which cuts access immediately. An access token stops working if the user leaves the workspace.

Callback for the hosted Claude apps: `https://claude.ai/api/mcp/auth_callback`.

## Tool annotations

Every tool now has `annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`. All Synapse tools are read-only.

## Data

Migration `20261020090000_oauth`:

- `oauth_clients`: id, name, redirect URIs.
- `oauth_codes`: code hash, PKCE challenge, expiry, used.
- `oauth_grants`: access and refresh hashes with expiries, last used, revoked.

## Settings

The Claude Code tab now leads with `claude mcp add --transport http synapse <url>` followed by `/mcp → Authenticate`. The token command is still offered. The Claude app tab is now the sign-in flow.

## Tests

- **Unit:** PKCE S256, redirect rules, port-agnostic loopback matching, response parameters.
- **e2e:** discovery and the 401 pointer, registration (accepted and rejected), the consent check, code + PKCE exchange (wrong verifier, single use), `/mcp` with the access token and annotations present, refresh rotation, connected apps and disconnect, wrong workspace (403), no PKCE (400).
- **Real run:** the MCP TypeScript SDK client (the same OAuth code path as Claude Code) did discovery, registered, opened the consent page in Chromium, got Allow clicked, exchanged the code, then listed 10 tools and called one.

## To submit to Claude's directory (owner action)

claude.ai/directory/manage → Submit new → MCP connector. You'll need:

- **URL:** `https://asksynapse.in/api/v1/mcp`
- **Auth:** OAuth with dynamic client registration
- **Docs URL**
- **Privacy:** `https://asksynapse.in/privacy`
- **Support email**
- **Icon**
- **A test account** with a scanned repository
