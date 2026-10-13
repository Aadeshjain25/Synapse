# 0004 · The browser only talks to the web origin

**Status:** Accepted (Phase 1, Part 7a)

## Context

In production the web app (Vercel) and API (Render) are on different sites. The refresh cookie is
`SameSite=Strict`, so a browser on the web site would never send it to the API's site, and
third-party cookies are increasingly blocked anyway.

## Decision

- `apps/web/next.config.js` rewrites `/api/v1/*` to the API (`API_INTERNAL_URL`). The browser calls
  relative URLs only.
- OAuth callbacks and the GitHub App Setup URL also go through the web origin (`API_URL` = the web
  URL), so cookies set during those redirects land on the right site.
- The API trusts `X-Forwarded-For` from a fixed number of proxy hops (`TRUST_PROXY`) so per-IP rate
  limits see real clients.
- GitHub webhooks go straight to the API (no cookies involved).

## Consequences

- First-party cookies everywhere, no CORS configuration in production.
- One extra hop (Vercel → Render) per API call; acceptable for this product's traffic.
- Wrong `TRUST_PROXY` = either everyone shares one rate limit (too low) or clients can spoof their IP
  (too high). It must match the real number of proxies.
