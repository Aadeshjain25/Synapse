# Synapse — Phase 1 Baseline (Task A1)

- **Date:** 2026-10-10
- **Commit:** `10e03ad` (main) + **uncommitted change** to `packages/database/prisma/schema.prisma`
- **Method:** fresh copy of the repo (no `node_modules`, no `.env` changes) on Linux, Node 22, pnpm 9.15.9.
  Nothing in the repository was changed except adding this file.
- **Not run here:** Prisma CLI (engine download blocked in the audit sandbox), Docker, e2e tests against a real DB.
  Commands to run these yourself are at the bottom.

## 1. What exists

| Area | State |
|---|---|
| Monorepo | Turborepo + pnpm workspaces: `apps/api` (NestJS 11), `apps/web` (Next.js 16), `packages/database` (Prisma 6.16), `packages/ui`, eslint/ts configs |
| API bootstrap | Good foundation: helmet, compression, cookie-parser, CORS, global `ValidationPipe` (whitelist + forbidNonWhitelisted), `/api/v1` prefix, Swagger at `/docs`, Joi env validation |
| API modules | **Real:** `health`, `repositories` (full CRUD + pagination + search + Prisma error mapping). **Empty scaffolds:** `auth`, `users`, `organizations`, `github` |
| Database | 2 migrations (Repository table only). Uncommitted schema adds `User`, `ProviderAccount`, `Organization` and rewrites `Repository` — **no migration exists for it** |
| Web | Unmodified create-turbo starter page |
| Infra | `infra/docker/docker-compose.yml`: Postgres 16, Neo4j 5, Redis 7 with volumes (no health checks) |
| Workers | `workers/ingestion`, `workers/indexing` — empty folders |
| Docs | `docs/domain-model.md` (entity list). `ARCHITECTURE.md`, `ROADMAP.md`, `CHANGELOG.md` are **empty**. Root `README.md` is the Turborepo starter |
| Tests | 13 Jest spec files — **all are auto-generated "should be defined" checks** (0 behaviour tests); 1 e2e test (health) |
| CI | None |
| Secrets | `.env` is gitignored and was **never committed** (checked git history) ✔ |

## 2. Command results

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | ✅ OK (875 packages, 1m25s) |
| `next build` (web) | ✅ OK |
| `tsc --noEmit` (web) / `eslint` (web) | ✅ OK / ✅ OK |
| `tsc --noEmit` (api) | ❌ **10 errors** — repositories module doesn't match the uncommitted schema |
| `nest build` (api) | ❌ same 10 errors |
| `jest` (api unit) | ⚠️ 12 tests pass, **1 suite fails to compile** (`repositories.controller.spec.ts`) |
| `eslint` (api) | ❌ 614 problems: ~598 are CRLF line-ending formatting; **16 real** (unsafe `any`/error types from the schema mismatch, floating promise in `main.ts`, untyped e2e body) |
| Root `pnpm test` | ❌ doesn't exist (no `test` script / turbo task) |

## 3. Findings (severity → Phase 1 task)

| # | Severity | Finding | Task |
|---|---|---|---|
| 1 | **Blocker** | Working-tree schema removes `RepositoryProvider`, `owner`, `url`, `externalId`, `installationId`, `isPrivate`, `isArchived`, `lastScannedAt` and requires `organization` + `visibility`, but `repositories` module/DTOs still use the old fields → API does not compile | B1 |
| 2 | **Blocker** | Schema change has **no migration**; DB created from migrations ≠ schema | B1 |
| 3 | **Major (security)** | `ProviderAccount.accessToken` / `refreshToken` stored in plain text | B2 / C1 (prefer GitHub App installation tokens minted on demand — store nothing long-lived) |
| 4 | **Major (multi-tenancy)** | `Organization` belongs to exactly one `User` — no memberships or roles; no way for a team to share a workspace | B1, B3 |
| 5 | **Major (multi-tenancy)** | `Repository.fullName` and `githubId` are **globally unique** → two workspaces can never connect the same repo; should be unique per workspace | B1, B4 |
| 6 | **Major (security)** | `repositories` endpoints have no auth and no workspace scoping — anyone can list/edit/delete every repo | B2, B4 |
| 7 | Major | Auth, users, organizations, github modules are empty | B2, B3, C1–C4 |
| 8 | Major | No CI, no root `test` script, no turbo `test` task | D3 |
| 9 | Major | Line endings: files are CRLF (Windows) but Prettier expects LF → 598 lint errors | D4 (add `.gitattributes` `* text=auto eol=lf` + `endOfLine` setting, reformat once) |
| 10 | Minor | Env validation requires Redis + Neo4j (not needed in Phase 1) but not `JWT_SECRET` / GitHub vars | A2 |
| 11 | Minor | No `.env.example` | A2 |
| 12 | Minor | `main.ts`: hardcoded log port 4000, CORS origin hardcoded, `bootstrap()` promise not handled | A2 |
| 13 | Minor | `tsconfig` not strict (`noImplicitAny: false`, `strictBindCallApply: false`) | D4 |
| 14 | Minor | `apps/api` imports `@prisma/client` directly instead of `@repo/database`; no `prisma generate` hook in the pipeline | A3 |
| 15 | Minor | docker-compose has no health checks; Neo4j not needed until Phase 2 | A3 |
| 16 | Minor | Repo IDs: schema uses `uuid()`, earlier migration used `cuid()` — pick one | B1 |
| 17 | Minor | `AppController`/`AppService` (Hello World) exist but are not registered in `AppModule` — dead code |  A1 cleanup |
| 18 | Minor | Starter README, empty ARCHITECTURE/ROADMAP/CHANGELOG, starter homepage | A5, E1–E4 |
| 19 | Info | `passport-github2` installed → suggests "Sign in with GitHub" was planned | Decision D-2 below |

## 4. Decisions (owner: Aadesh) — decided 2026-10-10

- ✅ **D-1:** `Workspace`
- ✅ **D-2:** **Both** — email + password *and* Sign in with GitHub, sharing one session system (access + rotating refresh tokens)
- ✅ **D-3:** Replace the draft schema with the Phase 1 target model in one clean migration

Original options considered:

- **D-1 Naming:** keep `Organization` or rename to `Workspace`? Recommendation: **Workspace** — "Organization" collides with GitHub organizations (the model even has `githubId`).
- **D-2 Login method:** email + password, or **Sign in with GitHub** only? Recommendation: **GitHub login only** for V1 (every user already has GitHub, no password storage/reset flows), plus our own access/refresh session tokens. Repo access stays with the **GitHub App**.
- **D-3 Uncommitted schema:** treat it as a draft and replace it with the Phase 1 target model (User, Workspace, Membership, RefreshToken/Session, GithubInstallation, Repository, Scan) in **one new migration**. Since there is no production data, we can also squash the two old migrations.

## 5. Proposed Phase 1 order (after decisions)

1. **A2/A3** — `.env.example`, env validation, `.gitattributes` + reformat, compose health checks, root `test` script
2. **B1** — schema + single clean migration + seed (A4)
3. **B2** — auth (per D-2), access + rotating refresh tokens in httpOnly cookies
4. **B3/B4** — memberships, roles guard, workspace-scoped repositories module + isolation tests
5. **C1–C4** — GitHub App install, repo list/select, Scan rows, webhook verification
6. **D1–D4** — real tests (target 25+), GitHub Actions CI, strict TS
7. **E1–E4** — README, ADR-001/002, architecture diagram, homepage; update this file (before → after)

## 6. Run these yourself on Windows (couldn't run in the audit sandbox)

```powershell
docker compose -f infra/docker/docker-compose.yml up -d postgres
pnpm --filter @repo/database prisma:generate
pnpm --filter @repo/database exec prisma migrate status --schema prisma/schema.prisma
pnpm --filter api test:e2e
```
Paste the output back to Claude; it gets added here.
