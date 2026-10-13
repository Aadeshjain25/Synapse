# Phase 1 · Part 7a: Web foundation and sign-in

**Branch:** `phase1/part7a-web-foundation` · **Status:** built, tests green in the sandbox; you verify locally.

## 1. What this part adds

| Area | What |
|---|---|
| Styling | Tailwind CSS v4 + shadcn/ui conventions (`components.json`), dark-first theme tokens in `app/globals.css` (zinc + violet `--brand`) |
| UI kit | `components/ui`: Button, Input, Label, Card, Alert. `components/brand/logo.tsx`: the cited-node logo |
| API client | `lib/api.ts`: same-origin fetch wrapper, refresh-on-401 with a single shared refresh, Nest error messages → `ApiError` |
| Auth | `/login`, `/signup` (email + password, Continue with GitHub), `?error=` codes from GitHub redirects shown as friendly text |
| App shell | `(app)` route group: session guard (redirects to `/login?next=…`), header with Sign out, `/workspaces` → first workspace, placeholder workspace page |
| Proxy | `next.config.js` rewrites `/api/v1/*` → the NestJS API (`API_INTERNAL_URL`, default `http://localhost:4000`) |
| Tests | Vitest in `apps/web`: 14 tests (refresh/retry logic, parallel 401s share one refresh, safe `?next=` redirects) |
| API | GitHub sign-in now lands on `/workspaces` instead of `/` |

## 2. Run it (PowerShell, repo root)

```powershell
git checkout phase1/part7a-web-foundation
pnpm install                 # new web dependencies; stop `pnpm dev` first (Windows EPERM)
pnpm db:up                   # Postgres
pnpm dev                     # API on :4000, web on :3000
```

Open http://localhost:3000.

## 3. Test checklist

- [ ] Home page shows the Synapse logo and "Ask your codebase anything."
- [ ] **Sign up** at `/signup` with a new email and a 10+ character password → lands on your workspace page.
- [ ] **Sign out** (top right) → back on `/login`.
- [ ] **Sign in** with the same email/password → workspace page again.
- [ ] Wrong password shows "Invalid email or password." (or the API's message).
- [ ] Visit http://localhost:3000/workspaces while signed out → redirected to `/login?next=/workspaces`.
- [ ] **Continue with GitHub** → GitHub → back on your workspace page.
- [ ] Session refresh: stay signed in > 15 minutes (or delete only the `synapse_at` cookie in DevTools → Application → Cookies), reload → still signed in.
- [ ] `pnpm --filter web test` → 14 passed.
- [ ] `pnpm lint`, `pnpm check-types`, `pnpm test` → all green.

## 4. Why the browser talks to /api/v1 on the web origin

The API's refresh cookie is `SameSite=Strict`. In production the web (Vercel) and API (Render) live on **different sites**, so the browser would never send that cookie to the API directly. Proxying through Next.js keeps every auth cookie **first-party** in all environments, and removes CORS from the picture.

To do in Part 7d (deploy):
1. Set `API_INTERNAL_URL` on Vercel to the Render API URL.
2. Point the GitHub App callback URLs at the **web** origin (`https://<web>/api/v1/auth/github/callback`, …) so cookies from the callback are set on the web domain.
3. Enable `trust proxy` in the API so rate limits see the real client IP (`X-Forwarded-For`), not the Next.js server.

## 5. Files

```
apps/web/
  app/layout.tsx, providers.tsx, globals.css, page.tsx
  app/(auth)/layout.tsx, login/page.tsx, signup/page.tsx
  app/(app)/layout.tsx, workspaces/page.tsx, workspaces/[workspaceId]/page.tsx
  components/ui/*, components/brand/logo.tsx, components/auth/*, components/app/*
  hooks/use-me.ts
  lib/api.ts (+test), lib/auth.ts, lib/redirect.ts (+test), lib/utils.ts
  next.config.js, postcss.config.mjs, vitest.config.ts, components.json
```

Removed: the Turborepo starter page styles and starter SVGs.

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| `pnpm install` EPERM on Windows | Stop `pnpm dev` / Prisma Studio (or `taskkill /F /IM node.exe`), rerun |
| Pages show "Can't reach the Synapse API" | API not running on :4000. Start `pnpm dev`, check http://localhost:4000/api/v1/health |
| Styles missing (plain HTML) | Restart `pnpm dev` after `pnpm install` so Tailwind's PostCSS plugin loads |
| GitHub button → `/login?error=github_disabled` | GitHub App env vars not set in `.env` (see Part 5 notes) |
| Signed in but redirected to `/login` | Cookies blocked for localhost, or API `WEB_URL` isn't `http://localhost:3000` |

## 7. Next: Part 7b

App shell with sidebar + workspace switcher, Repositories page (connect GitHub, list with status), Members & invites, Ask "coming soon".
