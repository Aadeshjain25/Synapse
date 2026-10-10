# Phase 1 · Part 1 — Clean base (notes)

> Branch: `phase1/part1-clean-base` · Commits: `9f72ae1` (baseline, on `main`) → `7cf8ebc` (Part 1)
> Status: ✅ built and checked in sandbox · ⏳ waiting for your local run (Section 3)

---

## 1. What we did, in order

### Step 0 — Baseline audit (task A1) → `docs/baseline.md`
Ran the repo from a fresh copy and wrote down reality before changing anything.
Key findings: API didn't compile (schema draft vs code mismatch), no auth/scoping on repositories,
plain-text GitHub tokens in the draft, all tests were "should be defined", no CI, 598 lint errors from line endings.
Decisions taken: **Workspace** naming · **email+password AND GitHub** login · **replace** the schema draft.
The draft was saved to `docs/drafts/schema-draft-2026-08.prisma` so nothing is lost.

### Step 1 — Line endings
- Added `.gitattributes` (`* text=auto eol=lf`) and `.editorconfig` (`end_of_line = lf`).
- Converted every text file to LF.
- **Why:** Windows editors write CRLF (`\r\n`), Prettier expects LF (`\n`). Every line was a lint error.
  `.gitattributes` makes Git store and check out LF on every OS, so this never comes back.

### Step 2 — Configuration that fails fast
- `.env.example` — every variable documented (copy it to `.env`).
- `apps/api/src/config/env.validation.ts` — Joi schema. Postgres is required; Redis/Neo4j/GitHub optional for Phase 1;
  `abortEarly: false` → you see **all** problems at once, not one per restart.
- `apps/api/src/config/app.config.ts` — typed config object (`nodeEnv`, `port`, `webUrl`).
- `apps/api/src/main.ts` — port and CORS origin come from config (no hardcoded `4000` / `localhost:3000`),
  Nest `Logger` instead of `console.log`, and `bootstrap().catch(...)` so a startup crash exits with a clear error.

### Step 3 — Health check that actually checks something
- `GET /api/v1/health` runs `SELECT 1` on Postgres.
  DB up → `200 {"status":"ok","checks":{"database":"up"}}` · DB down → `503`.
- 4 real unit tests (service: up/down · controller: 200/503) replaced the fake ones; e2e test updated.

### Step 4 — Scripts and tooling
- Root `package.json`: `test`, `db:up`, `db:up:all`, `db:down`, `db:generate`, `db:migrate`, `db:deploy`, `db:reset`, `db:studio`.
- `turbo.json`: new `test` task.
- `apps/api/package.json`: added `dev` (before this, **`pnpm dev` only started the web app**), `check-types`,
  `lint` no longer auto-fixes (CI must report, not silently change), `lint:fix` for local use.
- `packages/database/package.json`: `postinstall` runs `prisma generate`; added `prisma:migrate:reset`.
- `pnpm.overrides.typescript = 5.9.2` — keeps **one** Prisma client shared by `api` and `database` (see Section 2.5).
- Added `@types/compression`, `@types/cookie-parser` (removed the "unsafe call" lint errors in `main.ts`).

### Step 5 — Docker Compose
- `infra/docker/docker-compose.yml`: health checks on all services; Neo4j behind profile `graph`, Redis behind `queue`.
  `pnpm db:up` starts only Postgres and **waits until it's healthy**.

### Step 6 — Cleanup + README
- Removed unused `AppController` / `AppService` (Hello World, not registered anywhere).
- `README.md`: real quickstart, scripts table, structure, troubleshooting.

**Checks (sandbox, Linux):** `pnpm lint` ✅ · `pnpm check-types` ✅ (6 packages) · `pnpm test` ✅ 14 tests · `pnpm build` ✅ · your `.env` passes validation ✅

---

## 2. Concepts to understand (interview-ready answers)

**2.1 Why validate env at startup?** A missing `DATABASE_URL` should fail in the first second with a clear
message, not as a confusing error on the first request in production. "Fail fast, fail loud."

**2.2 What does `.gitattributes eol=lf` do?** Git normalises line endings in the repo and in every working copy,
independent of each developer's editor or `core.autocrlf` setting.

**2.3 Liveness vs readiness.** Liveness = "is the process alive?". Readiness = "can it serve traffic?"
(DB reachable). Our `/health` is a readiness check; Kubernetes will use this in Phase 6 to route traffic.

**2.4 Docker health checks + `--wait`.** "Container started" ≠ "Postgres accepts connections".
`pg_isready` tells Docker when it's truly ready; `--wait` blocks until then, so migrations never race the DB.

**2.5 pnpm peer dependencies.** pnpm creates a separate copy of a package for each combination of its peer deps.
`@prisma/client` has `typescript` as a peer, so two TypeScript versions = two Prisma clients, and
`prisma generate` only fills one of them → "client did not initialize" at runtime. Pinning TypeScript fixes it.

**2.6 Why `lint` without `--fix`?** CI must fail on bad code, not rewrite it. Fixing is a deliberate local action.

**2.7 Turborepo.** Runs a task (`dev`, `build`, `test`…) in every package that defines it, in dependency
order, with caching. A package without the script is silently skipped — which is why the API never started.

---

## 3. What YOU run now (Windows, PowerShell)

Open **PowerShell** (or the VS Code terminal) and go to the project:

```powershell
cd C:\Users\ASUS\Desktop\synapse
```

### 3.1 Confirm you're on the right branch and nothing is pending
```powershell
git branch --show-current        # expect: phase1/part1-clean-base
git status                       # expect: nothing to commit, working tree clean
git log --oneline -3             # expect: notes commit, 7cf8ebc, 9f72ae1
```
If `git status` lists many modified files with no real changes → run `git add --renormalize .` then `git status` again.

### 3.2 Install dependencies (lockfile changed + rebuilds the Prisma client)
```powershell
pnpm install
```
Expect at the end: `✔ Generated Prisma Client (v6.16.2) ...`.
If `pnpm` is not recognised: `corepack enable` then retry (or `npm i -g pnpm@9`).

### 3.3 Make sure your `.env` is complete
Your current `.env` already passes. Optional: add these two lines (defaults are used if missing):
```
NODE_ENV=development
WEB_URL=http://localhost:3000
```

### 3.4 Start Postgres and wait until healthy
```powershell
pnpm db:up
```
Expect: `Container synapse-postgres  Healthy`.
Check anytime with: `docker ps` → STATUS shows `(healthy)`.

### 3.5 Apply database migrations
```powershell
pnpm db:deploy
```
Expect: `All migrations have been successfully applied` or `No pending migrations to apply`.
If it errors about drift / failed migration → `pnpm db:reset` (wipes the local DB — fine, there's no real data).

### 3.6 Run unit tests
```powershell
pnpm test
```
Expect: `Tests: 14 passed, 14 total`.

### 3.7 Start the app
```powershell
pnpm dev
```
Turbo shows a split view with `api:dev` and `web:dev`. Wait for `API running on http://localhost:4000/api/v1`.
Then in your browser:

| URL | Expect |
|---|---|
| http://localhost:4000/api/v1/health | `{"status":"ok", ... "checks":{"database":"up"}}` |
| http://localhost:4000/docs | Swagger UI with **health** and **repositories** sections |
| http://localhost:3000 | Web app (still the starter page — replaced in Part 7) |

**Prove the health check works:** run `docker stop synapse-postgres`, refresh `/health` → **503** with `"database":"down"`.
Then `pnpm db:up` again → refresh → **200**. Stop the app with `Ctrl + C`.

### 3.8 Run the end-to-end test (needs Postgres up, app NOT required)
```powershell
pnpm --filter api test:e2e
```
Expect: `Health (e2e) ✓ GET /api/v1/health → 200 with database up`.

### 3.9 Send Claude the results
Paste the last ~10 lines of 3.2, 3.5, 3.6, 3.8 and the `/health` response. Any red text → paste it whole.

---

## 4. Troubleshooting

| Symptom | Fix |
|---|---|
| `Config validation error: "DATABASE_URL" is required` | `.env` missing or not in the repo root → `copy .env.example .env` |
| `container name "/synapse-postgres" is already in use` | It was started from another compose project → `docker rm -f synapse-postgres` then `pnpm db:up` |
| `port 5432 is already allocated` | Another Postgres is running (local install?) → stop it, or change the port in compose + `DATABASE_URL` |
| `@prisma/client did not initialize yet` | `pnpm db:generate` |
| `/health` → 503 | Postgres down → `pnpm db:up` |
| `pnpm dev` only shows `web:dev` | You're on an old commit → check 3.1 |
| `TypeError: this._moduleMocker.clearMocksOnScope is not a function` (every suite fails) | Jest found an **old** `jest-environment-node` in `C:\Users\ASUS\node_modules` (leftover from a React Native install in your home folder). Fixed by pinning `jest-environment-node` in `apps/api`; also consider deleting/renaming that stray folder |
| `--wait` flag not recognised | Update Docker Desktop (Compose v2.17+) |

---

## 5. Git workflow we use

- One branch per part: `phase1/part1-clean-base`, then `phase1/part2-database-model`, …
- See what changed in a commit: `git show --stat HEAD` · full diff: `git show HEAD`
- When Part 1 works on your machine, merge and push:
  ```powershell
  git checkout main
  git merge --no-ff phase1/part1-clean-base -m "Merge Part 1: clean base"
  git push origin main
  ```
  (Or push the branch with `git push -u origin phase1/part1-clean-base` and open a Pull Request on GitHub — good habit for Part 6 when CI arrives.)

---

## 6. Part 1 exit checklist

- [x] Line endings fixed, lint clean
- [x] `.env.example` + fail-fast validation
- [x] One-command scripts; `pnpm dev` starts API + web
- [x] `/health` checks the database (+ tests)
- [x] Compose health checks, optional services behind profiles
- [x] README quickstart
- [ ] **You:** steps 3.2–3.8 pass on Windows
- [ ] **You:** merged to `main` and pushed

## 7. Next — Part 2: database model
New Prisma schema (User, Workspace, Membership + roles, Session, AuthIdentity, GithubInstallation,
Repository, Scan), one clean starting migration replacing the old two, and a seed script
(demo owner + member + workspace). You'll run `pnpm db:reset` and `pnpm db:seed`.
