# Phase 1 · Parts 7b + 7c + 7d: App, landing page, deploy prep

**Branch:** `phase1/part7b-7d-app-landing-deploy` · **Status:** built; lint, types, unit tests and builds green in the sandbox. You verify locally (DB + e2e).

This completes the Phase 1 frontend. Next: final design edits, deploy, then Phase 2/3 (Ask Synapse).

## 1. What's new

### 7b · The app (`/workspaces/:id/…`)

| Screen           | What you can do                                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shell            | Sidebar with the cited-node logo, **workspace switcher** (+ New workspace), nav, user menu (sign out). Mobile: top bar + drawer                                                                              |
| **Repositories** | Connect GitHub (App install), "GitHub is connected / pending approval / error" banners, **Add repositories** dialog (pick installation → tick repos), status filter tabs, search, pagination, remove (admin) |
| **Members**      | Members with roles; admins change roles / remove; you can leave. **Invite people** → copyable one-time link. Pending invitations with revoke                                                                 |
| **Ask**          | "Coming soon" preview: question bar, cited answer, highlighted code receipt                                                                                                                                  |
| **Settings**     | Rename (admin), slug + workspace ID, delete workspace (owner, type the name to confirm)                                                                                                                      |
| `/invite?token=` | Accept an invitation. Signed out → create account / sign in and come back (also works through Sign in with GitHub). Friendly messages for wrong email / expired / already a member                           |

### 7c · Public site

- **Landing page** `/` with the Three.js hero (neural codebase graph; a path lights up for each example question, answer card with real citations), How it works, Product bento, Security, Early-access form, footer. Respects reduced motion, pauses off-screen, code-split so three.js never blocks first paint.
- **Waitlist / design-partner form** → `POST /api/v1/waitlist` (new `waitlist_entries` table).
- `/privacy`, custom 404, cited-node favicon (`app/icon.svg`), social preview image (`/opengraph-image`), `robots.txt`, `sitemap.xml`.
- **Invite-only signups** (`SIGNUPS_OPEN=false`): only allow-listed emails or people with a pending invitation can create accounts (password _and_ GitHub). Others see "Synapse is invite-only — join the waitlist".
- A web test checks every citation on the landing page still points at the right line of `apps/api` (`lib/demo.test.ts`). If you edit `auth.service.ts` and it fails, update the line numbers in `apps/web/lib/demo.ts`.

### 7d · Deploy prep

- `TRUST_PROXY` (Express `trust proxy`) so rate limits see real client IPs behind Vercel/Render.
- Security headers on the web (`X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`).
- `render.yaml`, [`docs/deploy.md`](../deploy.md) (Neon + Render + Vercel + production GitHub App), six ADRs in [`docs/adr`](../adr), README with an architecture diagram.

## 2. Run it (PowerShell, repo root)

Stop `pnpm dev` first (Windows locks files during install).

```powershell
git checkout -b phase1/part7b-7d-app-landing-deploy   # already done for you if you see the commit
pnpm install                                          # three, radix dialog/dropdown, sonner
pnpm db:up
pnpm db:migrate                                       # applies 20261013180000_waitlist
pnpm dev
```

Add to your `.env` (see `.env.example`):

```
SIGNUPS_OPEN=true
SIGNUP_ALLOWLIST=
TRUST_PROXY=0
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

## 3. Test checklist

**Landing** (http://localhost:3000)

- [ ] Graph animates; the question types itself, a white path traces through the graph, the answer card appears with 3 citations; it cycles through 3 questions.
- [ ] Narrow the window to phone width: graph on top, copy below, nothing overflows.
- [ ] Early-access form: enter an email → "You're on the list." Check the row: `pnpm db:studio` → `WaitlistEntry`.
- [ ] "Apply as a design partner" opens the extra fields; submit again with the same email → still OK (updates the row).
- [ ] `/privacy` and `/some-missing-page` (404) look right. Browser tab shows the cited-node icon.

**App**

- [ ] Sign in → lands on **Repositories** with the sidebar.
- [ ] Connect GitHub → install → back with the green banner and the **Add repositories** dialog open → connect 1–2 repos → they appear as Active, "Not scanned yet".
- [ ] Filter tabs + search work. ⋯ → Remove → confirm → gone.
- [ ] Workspace switcher → **New workspace** → you land in it; switch back.
- [ ] **Members** → Invite people → copy link. Open it in a private window → Create an account **with that email** → you join the workspace.
- [ ] Same link again → "This invitation has expired" (used). Wrong email → "different email" with Sign out.
- [ ] Change the new member's role, then remove them.
- [ ] **Ask** shows the coming-soon preview. **Settings** → rename (sidebar updates) → delete the test workspace.

**Invite-only**

- [ ] Set `SIGNUPS_OPEN=false` in `.env`, restart `pnpm dev`. Sign up with a random email → invite-only message with "Join the waitlist".
- [ ] Add that email to `SIGNUP_ALLOWLIST`, restart → signup works. Set `SIGNUPS_OPEN=true` again afterwards.

**Automated**

```powershell
pnpm lint
pnpm check-types
pnpm test                       # api 108 · web 36
pnpm --filter api test:e2e      # needs pnpm db:up + the new migration
pnpm build
```

## 4. Commit / PR

Already committed for you. Then:

```powershell
git push -u origin phase1/part7b-7d-app-landing-deploy
```

Open the PR → wait for CI green → merge → `git checkout main; git pull`.

## 5. Things to edit before going live

- `apps/web/lib/site.ts`: contact email shown on `/privacy` (currently your Gmail).
- Landing copy in `components/landing/*` and the "How it works" numbers (142 / 61 / 18 are illustrative).
- Follow [`docs/deploy.md`](../deploy.md) to go live (Neon → Render → Vercel → production GitHub App).

## 6. Files

```
apps/api
  src/modules/auth/signup-policy.service.ts (+spec)     invite-only rule
  src/modules/waitlist/*  (+spec)                       POST /waitlist
  src/main.ts, config/*                                 TRUST_PROXY, SIGNUPS_OPEN, SIGNUP_ALLOWLIST
  test/waitlist.e2e-spec.ts, test/utils/e2e-env.ts
packages/database/prisma: schema.prisma (WaitlistEntry), migrations/20261013180000_waitlist
apps/web
  app/page.tsx, privacy/, invite/, not-found.tsx, icon.svg, opengraph-image.tsx, robots.ts, sitemap.ts
  app/(app)/workspaces/[workspaceId]/{layout,page}.tsx, repositories/, members/, ask/, settings/
  components/landing/*   (hero.tsx + neural-graph.ts = Three.js)
  components/app/*, components/workspace/*, components/answer/*, components/ui/{badge,dialog,dropdown-menu,…}
  lib/{workspaces,github,repositories,roles,format,waitlist,demo,site,errors,pending-invite}.ts (+tests)
render.yaml, docs/deploy.md, docs/adr/*, README.md, .env.example, turbo.json
```
