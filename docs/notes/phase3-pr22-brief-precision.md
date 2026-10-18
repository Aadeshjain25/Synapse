# Phase 3 · PR 22 · Sharper brief, joined commit titles, CIMD sign-in

Running `plan_change` on our own repo after the OAuth PR showed noise. The brief listed `oauth.service.ts`, `oauth.controller.ts` and `mcp.controller.ts` for "add rate limiting to the refresh token endpoint", only because they contain "refresh" and "token". It also suggested `ApiTokenDto` as the pattern instead of `CREDENTIAL_LIMIT`. This PR fixes those problems and two smaller ones.

## plan_change precision

- **Common words count less.** Each task word is weighted by how rare it is in the repository (inverse document frequency over file paths and declaration names, 0.35–1). "token" appears in dozens of files and counts about half, while "throttle" or "limit" count fully. This only applies to repositories with 20+ files.
- **Stay in the area.** Areas reuse the PR bot's `areaOf`, e.g. `apps/api/modules/auth`. A file outside the area of the two best matches, with no import link to it, gets half its score, so it falls below the 40% cutoff.
- **Coverage counts uncommon words only.** "Matches two of the task's words" now means two words that aren't common.
- **The handler first.** A declaration whose name is made only of task words (`refresh`) ranks above one that merely contains one (`refreshCookie`).
- **Reuse needs a real match.** A single common word ("token" in `getInstallationToken`) no longer qualifies.
- **PR titles aren't decisions.** An unconfirmed "decision" that is just the PR's title is no longer shown or used as a guardrail.
- **The pattern comes from where you're working.** Examples used in the files the brief lists get a bonus, so `CREDENTIAL_LIMIT` (used on login, next to refresh) wins. Only examples whose body is already quoted are skipped, not ones that are merely listed. The pattern now shows **how it's applied** too: up to 2 "used at file:line: `@Throttle(CREDENTIAL_LIMIT)`" lines.

## why: whole commit titles

GitHub's GraphQL cuts long commit titles at about 72 characters ("…refresh tok…" + "…ens (Part 3)"). `joinCutHeadline` puts them back together.

## OAuth: Claude's published identity (CIMD)

- **Metadata:** the authorization server metadata now advertises `client_id_metadata_document_supported: true`. Clients such as Claude ("Use Claude's published identity") and Claude Code can identify with an HTTPS metadata URL instead of registering. Anthropic recommends this for directory listings, because DCR creates a client on every connection.
- **Checks on the document:**
  - HTTPS on a public host, with a path; no IP literals, localhost or `.internal`
  - no redirects, a 5 s timeout, 64 KB at most
  - JSON whose `client_id` is its own URL, with allowed redirect URIs, for a public client only
- **Storage:** the document is cached for an hour and recorded as an `oauth_clients` row (id = the URL), so codes and grants work unchanged.

## Tests

- **Unit:** the real-size plan (25 files: auth vs oauth/github/mcp noise, handler first, no "token"-only reuse, PR-title decision ignored), `joinCutHeadline`, CIMD document checks (accepted, mismatched, bad redirects, confidential client, fetch failure, private hosts never fetched).
- **e2e:** the CIMD flow end to end (metadata flag, consent check, approve, token exchange, `/mcp`).
