# Phase 1 · Part 3 — Email + password authentication (notes)

> Branch: `phase1/part3-email-auth`
> Status: ✅ built and checked in sandbox (48 unit tests) · ⏳ your local run (Section 4)

## 1. What we built

| Endpoint | Auth | What it does |
|---|---|---|
| `POST /api/v1/auth/signup` | public, 5/min/IP | Creates user (argon2id) + personal workspace (you = OWNER) + session. Sets cookies. |
| `POST /api/v1/auth/login` | public, 5/min/IP | Checks password, records `last_login_at`, new session. Sets cookies. |
| `POST /api/v1/auth/refresh` | refresh cookie | Rotates the refresh token, issues a new access token. |
| `POST /api/v1/auth/logout` | refresh cookie | Revokes the session, clears cookies. Always 204. |
| `GET  /api/v1/auth/me` | **login required** | You + your workspaces and roles. |

**Everything else now requires login by default** (global guard). Only routes marked `@Public()` are open:
health + the four auth endpoints above. `/repositories` now returns 401 without a token.

### Files (apps/api/src/modules/auth)
| File | Responsibility |
|---|---|
| `auth.controller.ts` | HTTP layer: routes, cookies, rate limits, Swagger docs |
| `auth.service.ts` | Business logic: signup, login, refresh rotation + reuse detection, logout, me |
| `token.service.ts` | Sign/verify JWT access tokens; generate + SHA-256-hash refresh tokens |
| `password.service.ts` | argon2id hash/verify + timing equaliser |
| `auth.cookies.ts` | Cookie flags in one place |
| `guards/jwt-auth.guard.ts` | Global guard: Bearer header or `synapse_at` cookie |
| `decorators/public.decorator.ts`, `current-user.decorator.ts` | `@Public()`, `@CurrentUser()` |
| `src/app.setup.ts` | Shared HTTP setup (helmet, CORS, cookies, validation) for main.ts **and** e2e tests |

Also: removed unused deps (`bcrypt`, `jsonwebtoken`, `passport*`) — fewer packages, smaller attack surface.

## 2. How a login works (the flow to explain in interviews)

```
login(email, password)
  └─ argon2.verify ──ok──► create Session { family_id: new, refresh_token_hash: sha256(rt) }
                          ├─ access token  = JWT { sub: userId, sid: sessionId }, 15 min, HS256
                          └─ refresh token = 32 random bytes (opaque), 30 days

browser stores:  synapse_at  httpOnly, SameSite=Lax,    Path=/              (15 min)
                 synapse_rt  httpOnly, SameSite=Strict, Path=/api/v1/auth   (30 days)

every request ── guard verifies JWT signature + expiry (no DB hit) ──► req.user = { id, sessionId }

after 15 min ── POST /auth/refresh (browser sends synapse_rt automatically)
  ├─ token valid    → new session row (same family), old row revoked + replaced_by → new cookies
  ├─ token reused   → someone copied it → revoke the WHOLE family → user must log in again
  │   (except within 10 s of rotation: two tabs refreshing at once — just 401, no lockout)
  └─ expired/unknown → 401, cookies cleared
```

## 3. Concepts (interview-ready)

**Why two tokens?** Access tokens are checked on every request without a DB lookup (fast) but can't be
revoked early — so they live only 15 min. Refresh tokens are checked against the DB (revocable) but only
used once every 15 min.

**Why httpOnly cookies instead of localStorage?** JavaScript can't read httpOnly cookies, so an XSS bug
can't steal the tokens. `SameSite` stops other sites from sending them (CSRF protection).
`Path=/api/v1/auth` means the long-lived refresh cookie is never sent to any other endpoint.

**Why hash refresh tokens with SHA-256 but passwords with argon2?** Refresh tokens are 256 random bits —
impossible to guess, so a fast hash is enough. Passwords are human-chosen and guessable, so they need a
deliberately slow, memory-hard hash (argon2id) to make offline cracking expensive.

**Reuse detection.** A refresh token is single-use. If a used one appears again, either the user or an
attacker has a copy — we can't tell which, so we kill the whole family. Attackers lose access; the real
user just logs in again.

**Optimistic locking.** Rotation uses `UPDATE … WHERE id = ? AND revoked_at IS NULL`. If two requests race,
only one update matches (`count = 1`); the other gets `count = 0` and its transaction rolls back.

**User enumeration & timing.** Login returns the same message for "no such email" and "wrong password",
and runs a dummy argon2 verify for unknown emails so response time doesn't reveal which emails exist.
(Signup *does* reveal "email already registered" — a normal B2B trade-off for usability.)

**Secure by default.** A global guard + `@Public()` opt-out means a new endpoint is protected even if
you forget to think about auth. The opposite (opt-in guards) fails open.

**Rate limiting.** `@nestjs/throttler`: 100 req/min/IP globally, 5/min on signup and login → slows
password guessing. (Behind a load balancer we'll need `trust proxy` so the real client IP is used — Phase 4.)

**Known gap (fixed in Part 4):** any logged-in user can still pass any `workspaceId` to `/repositories`.
Part 4 adds membership checks so you can only see workspaces you belong to.

## 4. What YOU run (Windows, PowerShell)

```powershell
cd C:\Users\ASUS\Desktop\synapse
git branch --show-current            # expect: phase1/part3-email-auth
pnpm install                         # new deps: @nestjs/jwt, @nestjs/throttler, argon2
```

### 4.1 Add the JWT secret to `.env` (required — the API won't start without it)
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```
Copy the output and add these lines to `.env` (you can delete the old `JWT_SECRET=` line):
```
JWT_ACCESS_SECRET=<paste the 64-character value>
ACCESS_TOKEN_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=30
```

### 4.2 Tests
```powershell
pnpm test                            # expect: Tests: 48 passed
pnpm --filter api test:e2e           # expect: 2 suites, 6 tests passed (health + full auth flow)
```

### 4.3 Try it in Swagger — http://localhost:4000/docs  (`pnpm dev` first)
1. **POST /auth/login** → body `{ "email": "owner@synapse.test", "password": "<printed by pnpm db:seed>" }` → 200.
   Copy `accessToken` from the response.
2. **GET /auth/me** → 200 (the browser sends the cookie) → you see *Synapse Demo* with role OWNER.
3. Click **Authorize** (top right) → paste the access token → now Bearer auth also works.
4. **POST /auth/refresh** → 200, new token. Call it again → 200 again: the browser always sends the
   newest refresh cookie, and each call rotates it.
5. **POST /auth/logout** → 204. Then **GET /auth/me** without the Authorize token → 401.
6. Try **POST /auth/login** with a wrong password 6 times → the 6th returns **429 Too Many Requests**.
7. **POST /auth/signup** with your own email → you get your own workspace. Check it in `pnpm db:studio`:
   `sessions` table shows hashes (never raw tokens); `users.password_hash` starts with `$argon2id$`.

### 4.4 Merge and push
```powershell
git checkout main
git merge --no-ff phase1/part3-email-auth -m "Merge Part 3: email + password auth"
git push origin main
git push origin phase1/part3-email-auth
```

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| API exits: `"JWT_ACCESS_SECRET" is required` / `length must be at least 32` | Step 4.1 |
| API exits: `"JWT_ACCESS_SECRET" contains an invalid value` | You copied the placeholder from `.env.example` — generate a real one |
| `/auth/me` → 401 in Swagger right after login | Click **Authorize** and paste `accessToken`, or check the browser isn't blocking cookies for localhost |
| e2e: `429 Too Many Requests` | You ran e2e many times within a minute — wait 60 s |
| `Cannot find module 'argon2'` | `pnpm install` |

## 6. Exit checklist
- [x] signup / login / refresh / logout / me
- [x] argon2id passwords, hashed refresh tokens, rotation + reuse detection with grace window
- [x] httpOnly cookies + Bearer support; global guard; rate limits
- [x] 48 unit tests; e2e auth flow written
- [ ] **You:** `.env` secret added, unit + e2e pass, Swagger checks done, merged and pushed

## 7. Next — Part 4: workspaces & roles
Workspace endpoints (create, list, members, invite, change role, remove), a membership guard that takes
the workspace from the URL and checks your role, repositories moved under `/workspaces/:id/repositories`,
and isolation tests proving user A can never read workspace B.

## 8. Incident: GitGuardian "Company Email Password" (2026-10-12)

**What it flagged:** the demo seed login (`owner@synapse.dev` + a fixed password) written in the seed, the
Swagger example and these notes — commit `572254a`, merged in `7f97c29`.

**Real impact: none.** It was a local-only demo account that exists only in your Docker database; it is
not a password for any real system, and the seed refuses to run in production. Real secrets were checked:
`.env` has never been committed (it's in `.gitignore`), and the `JWT_ACCESS_SECRET` value appears in
**0** commits.

**Fix (`fix/remove-demo-credentials`):**
- No credential is hard-coded anymore: the seed uses `SEED_DEMO_PASSWORD` from `.env`, or generates a random
  one and prints it on every run.
- Demo emails moved to `@synapse.test` (reserved TLD — can never be a real company address; `synapse.dev`
  could belong to someone).
- Swagger examples and notes no longer contain a password.
- The old value stays in Git history; that's acceptable because it was never a real credential.
  In GitGuardian, resolve the incident as **"Test credential / false positive"**.

**Lesson:** treat demo/test credentials like secrets — read them from env or generate them. Scanners
can't tell a demo password from a real one, and neither can an attacker reading a public repo.
