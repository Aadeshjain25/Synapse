# Phase 1 · Part 5 — GitHub integration (notes)

> Branch: `phase1/part5-github`
> Status: ✅ built and checked in sandbox (97 unit tests + app boot smoke test) · ⏳ your live run (Section 4)

## 1. What we built

| Endpoint | Who | What it does |
|---|---|---|
| `GET /workspaces/:id/github/install-url` | ADMIN | Returns the GitHub App install link (with a signed `state`) |
| `GET /github/installations/callback` | browser (from GitHub) | GitHub's *Setup URL*. Verifies state, then bounces through OAuth to prove access |
| `GET /auth/github/login` | browser | **Sign in with GitHub** — redirects to GitHub |
| `GET /auth/github/callback` | browser (from GitHub) | One OAuth callback for two purposes: **login** or **link installation** |
| `GET /workspaces/:id/github/installations` | MEMBER | Installations linked to the workspace |
| `GET /workspaces/:id/github/installations/:installationId/repositories` | ADMIN | Repos the installation can see, live from GitHub, with `connected` flag |
| `POST /workspaces/:id/github/repositories` | ADMIN | Connect selected repos `{ installationId, githubRepoIds[] }` + queue a first scan each |
| `POST /github/webhooks` | GitHub servers | HMAC-verified, idempotent webhook receiver |

### Files (`apps/api/src/modules/github`)
| File | Responsibility |
|---|---|
| `github-api.service.ts` | GitHub REST over `fetch`: app JWT (RS256), installation tokens (cached in memory), OAuth code exchange, user/emails/installations, pagination |
| `github-state.service.ts` | Signed 10-min OAuth `state` + browser-bound nonce cookie |
| `github-installations.service.ts` | Link installation (with access proof), list, available repos, connect + queue scans |
| `github-auth.service.ts` | Sign in with GitHub: login / safe linking / new user + workspace |
| `github-webhooks.service.ts` | Signature check, delivery idempotency, installation lifecycle → repo status |
| `github-workspace.controller.ts` | Workspace-scoped endpoints (behind `WorkspaceAccessGuard`) |
| `github-callbacks.controller.ts` | Browser redirects + webhook receiver (`@Public`, trust via state/HMAC) |
| `config/github.config.ts` | Loads app settings + private key; `enabled=false` → GitHub routes return 503 |
| `scripts/webhook-proxy.mjs` | `pnpm webhooks:dev` — forwards smee.io → localhost |

## 2. The flows

### Connect GitHub to a workspace
```
Admin ─► GET /workspaces/W/github/install-url
          ↳ sets cookie synapse_gh_nonce=N ; returns github.com/apps/<slug>/installations/new?state=S1{install,W,user,N}
Browser ─► GitHub: choose account + repos → Install
GitHub ─► GET /github/installations/callback?installation_id=I&state=S1
          ↳ verify S1 (signature, 10 min, purpose, nonce == cookie)
          ↳ redirect to GitHub OAuth with S2{link,W,user,I,N}
GitHub ─► GET /auth/github/callback?code=C&state=S2
          ↳ verify S2 → exchange C for a user token (used once, never stored)
          ↳ user still ADMIN of W?  GitHub says this user can access installation I?   ← anti-hijack
          ↳ upsert github_installations(I → W) → redirect web /workspaces/W?github=connected
Admin ─► GET …/installations/:id/repositories   → pick → POST …/github/repositories → repos + QUEUED scans
```

**Why the extra OAuth hop?** `installation_id` arrives in a URL anyone can edit. Without proof, an attacker
could paste *your* installation id into their own callback and connect your private repos to *their*
workspace. Asking GitHub "which installations can this user access?" closes that hole.

### Sign in with GitHub
```
GET /auth/github/login → GitHub → GET /auth/github/callback?code&state{login,N}
  known GitHub id                       → log in
  new id, same VERIFIED email in Synapse → link identity, log in
  new id, email exists but UNVERIFIED    → refused (?error=email_exists_unverified)
  new id, new email                      → create user (email verified) + personal workspace
→ same session cookies as password login → redirect to the web app
```

### Webhooks
```
GitHub ─► smee.io ─► pnpm webhooks:dev ─► POST /api/v1/github/webhooks
  1. HMAC-SHA256(raw body, secret) == X-Hub-Signature-256 (constant-time)   else 401
  2. INSERT github_webhook_deliveries(id = X-GitHub-Delivery)               duplicate → skip
  3. installation deleted/suspend      → installation DELETED/SUSPENDED, its repos DISCONNECTED
     installation unsuspend            → ACTIVE again
     installation_repositories removed → those repos DISCONNECTED (added → reconnected if known)
  4. mark processed_at — or on error delete the claim so GitHub's retry can try again
```

## 3. Concepts (interview-ready)

**Three GitHub credentials.** *App JWT* (RS256 with the app's private key, 10 min) = "I am the app".
*Installation token* (1 h, minted with the JWT) = "act inside this customer's installation".
*User token* (OAuth) = "act as this GitHub user". Least privilege: we use each only where needed and store none.

**OAuth `state`.** Prevents CSRF on the callback. Ours is signed, short-lived, purpose-tagged, and bound to
the browser by a nonce cookie — a state value copied from someone else's browser fails.

**Confused-deputy / installation hijacking.** Never trust ids in redirect URLs; verify the user's access
with GitHub before linking.

**Account linking by email is dangerous** unless both sides verified the email — otherwise pre-registering
a victim's email gives an attacker a backdoor. We only auto-link verified accounts.

**Webhook security.** HMAC over the *raw* bytes (we enabled Nest `rawBody` — re-serialised JSON wouldn't
match), constant-time compare, and idempotency because GitHub retries and can deliver twice.

**Why `fetch` instead of Octokit?** Fewer dependencies, no ESM/CommonJS friction, every call explicit and
easy to mock. If we later need many endpoints, Octokit is a reasonable swap.

**Upstream errors are 502, not 500.** If GitHub fails, it's a *bad gateway*, not our bug.

## 4. What YOU run (Windows, PowerShell)

```powershell
cd C:\Users\ASUS\Desktop\synapse
git branch --show-current            # expect: phase1/part5-github
pnpm install                         # adds smee-client + dotenv (dev only)
pnpm test                            # expect: Tests: 97 passed
pnpm --filter api test:e2e           # expect: 4 suites passed (adds GitHub webhooks)
```

### 4.1 One-time: check the GitHub App URLs (GitHub → your app → General)
- **Callback URL**: `http://localhost:4000/api/v1/auth/github/callback`
- **Setup URL**: `http://localhost:4000/api/v1/github/installations/callback` + ✅ *Redirect on update*
- **Webhook URL**: your smee.io URL · **Webhook secret**: same as `.env`
- Permissions & events → Repository **Contents: Read-only**, Account **Email addresses: Read-only**

### 4.2 Live test (two terminals)
```powershell
# Terminal 1
pnpm dev
# Terminal 2
pnpm webhooks:dev                    # shows "Forwarding https://smee.io/… → http://localhost:4000/…"
```
In the browser at **http://localhost:4000/docs** (same browser for every step — the nonce cookie lives there):
1. **Sign in with GitHub:** open http://localhost:4000/api/v1/auth/github/login → approve on GitHub →
   you land on `http://localhost:3000/` (the web UI comes in Part 7, so that page is still the starter).
   Then `GET /auth/me` in Swagger → 200 with your GitHub email and a personal workspace.
2. `GET /workspaces` → copy your workspace id.
3. `GET /workspaces/{id}/github/install-url` → open the returned `url` in a **new tab** → pick your account
   and *Only select repositories* → choose 1–2 repos → **Install**.
   You're sent through GitHub authorization and land on `…:3000/workspaces/{id}?github=connected`.
4. `GET /workspaces/{id}/github/installations` → copy the installation `id`.
5. `GET /workspaces/{id}/github/installations/{installationId}/repositories` → your repos, `connected: false`.
6. `POST /workspaces/{id}/github/repositories` with `{ "installationId": "…", "githubRepoIds": ["…"] }`
   → 201. Check `pnpm db:studio` → `repositories` (real GitHub data) and `scans` (status QUEUED).
7. **Webhook:** on GitHub → app → *Install App* → ⚙ configure → remove one repo → Terminal 2 shows a
   POST 200; in Studio that repository becomes `DISCONNECTED`.

### 4.3 Then
Tell Claude "Part 5 passed" (or paste anything red) → it merges; you `git push origin main`.

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| API won't start: `GITHUB_PRIVATE_KEY_PATH points to … can't be read` | Key file missing/moved — `Test-Path C:\Users\ASUS\.synapse\github-app.pem` |
| GitHub routes return **503** | One of the 6 GitHub settings is empty in `.env` |
| Redirect ends with `?error=invalid_state` | Different browser/profile than where you started, or > 10 min passed — start again |
| GitHub page says *"redirect_uri is not associated with this application"* | Callback URL in the app settings doesn't exactly match 4.1 |
| `?github_error=forbidden` after install | You're not ADMIN of that workspace, or GitHub says your account can't access that installation |
| `?github_error=conflict` | That installation is already linked to another Synapse workspace |
| `?error=email_exists_unverified` | You already signed up with that email + password; log in with password (linking from settings comes later) |
| Webhook terminal shows **401** | Webhook secret in GitHub ≠ `.env` |
| `pnpm webhooks:dev` → "not set" | `GITHUB_WEBHOOK_PROXY_URL` missing in `.env` |

## 6. Exit checklist
- [x] Install flow with anti-hijack verification
- [x] Repo listing + connect from GitHub metadata, first scan queued
- [x] HMAC-verified, idempotent webhooks updating installation/repo status
- [x] Sign in with GitHub (safe linking)
- [x] 27 new unit tests (97 total) + webhook e2e + DI boot smoke check
- [ ] **You:** unit + e2e pass; live steps 4.2 work; merged and pushed

## 7. Next — Part 6: quality & CI
GitHub Actions (lint, typecheck, unit + e2e with a Postgres service container), branch protection,
strict TypeScript, faster tests, PR workflow.
