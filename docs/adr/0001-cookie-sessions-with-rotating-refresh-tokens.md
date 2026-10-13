# 0001 · httpOnly cookie sessions with rotating refresh tokens

**Status:** Accepted (Phase 1, Part 3)

## Context

Synapse holds access to private source code, so a stolen session is expensive. Tokens in
`localStorage` can be read by any script that runs on the page (XSS).

## Decision

- A short-lived JWT access token (15 min) in the `synapse_at` cookie: httpOnly, `SameSite=Lax`, `Path=/`.
- An opaque refresh token in `synapse_rt`: httpOnly, `SameSite=Strict`, `Path=/api/v1/auth`, stored only
  as a SHA-256 hash in `sessions`.
- Every refresh **rotates** the token inside a session family. Replaying an already-rotated token
  (outside a 10-second grace window for racing tabs) revokes the whole family.
- `Secure` in production. Login and signup are rate-limited to 5/min/IP.

## Consequences

- JavaScript never sees a token; XSS can't exfiltrate a session.
- Theft is detectable: the attacker's or the victim's next refresh trips reuse detection.
- The browser and API must share a site for the cookies to flow → see [0004](0004-same-origin-api-proxy.md).
- The web client needs refresh-and-retry logic, with one shared refresh for parallel 401s (`apps/web/lib/api.ts`).
