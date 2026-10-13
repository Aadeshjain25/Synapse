# 0003 · A read-only GitHub App, not an OAuth app

**Status:** Accepted (Phase 1, Part 5)

## Context

Synapse needs to read repositories and hear about pushes. An OAuth app acts as the user, with broad
scopes (`repo` = read **and write** to everything they can see).

## Decision

- A GitHub App with **read-only** Contents and Metadata permissions, installed per account or org,
  limited to repositories the installer picks.
- Installation tokens are minted per request from the app's private key (never stored).
- Linking an installation to a workspace requires proving, through OAuth, that the user can access
  that installation (stops someone pasting another account's `installation_id`).
- Webhooks are HMAC-verified on the raw body and de-duplicated by delivery id.
- The same app also provides "Sign in with GitHub" (verified primary email only; never auto-links to an
  unverified local account).

## Consequences

- Customers can see and limit exactly what Synapse reads, and it can never push.
- One more secret to manage (the private key): kept outside the repo locally, an env var in production.
