# Synapse

[![CI](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml/badge.svg)](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml)

**Ask your codebase anything. Get answers with receipts.** Synapse builds a persistent, evidence-backed understanding of a
software system — its code, history, changes and (later) production behaviour — and answers questions
about it with citations.

> Status: live with open sign-ups and paid plans. AI agents (Claude Code, Cursor, Claude) connect over MCP.
> Languages: TypeScript, JavaScript and Python. More every week. History of the early phases: [`docs/baseline.md`](docs/baseline.md).

**Try it on any public repo, no signup:** [asksynapse.in/github](https://asksynapse.in/github). Ask where a feature lives, how a flow works, which tests cover it or what's unused.

**Live:** [asksynapse.in](https://asksynapse.in) · Security reports: [`/.well-known/security.txt`](https://asksynapse.in/.well-known/security.txt)

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    L[Landing + waitlist]
    A[App: workspaces, repositories, members]
  end
  L & A -->|"/api/v1/* same origin"| W[Next.js 16 · apps/web]
  W -->|rewrite| API[NestJS 11 · apps/api]
  GH[GitHub App] -->|webhooks · HMAC| API
  API --> PG[(PostgreSQL 16 · Prisma)]
  API --> J[pg-boss jobs · repo scans]
  M[MCP clients · Claude Code, Cursor] -->|OAuth| API
```

- **Auth:** httpOnly cookie sessions, rotating refresh tokens with reuse detection, GitHub sign-in.
- **Tenancy:** everything belongs to a workspace; non-members get 404.
- **GitHub:** read-only GitHub App, verified installation linking, idempotent HMAC-checked webhooks.
- **Web:** dark-first Tailwind v4 + shadcn/ui, Three.js hero, same-origin API proxy.

Decisions and trade-offs: [`docs/adr`](docs/adr). Deploying: [`docs/deploy.md`](docs/deploy.md).

## Stack

| Layer   | Tech                                                                                   |
| ------- | -------------------------------------------------------------------------------------- |
| Web     | Next.js 16, React 19, Tailwind CSS 4, shadcn/ui, TanStack Query, Three.js (`apps/web`) |
| API     | NestJS 11 (`apps/api`) — REST under `/api/v1`, Swagger at `/docs`                      |
| Data    | PostgreSQL 16 + Prisma 6 (`packages/database`) — source of truth                       |
| Jobs    | pg-boss on PostgreSQL (repo scans, history sync); code graph stored in Postgres        |
| Tooling | pnpm workspaces, Turborepo, Jest, Vitest, ESLint, Prettier                             |
| Hosting | Vercel (web) · Render (API) · Neon (Postgres) — see [`docs/deploy.md`](docs/deploy.md) |

## Prerequisites

- Node.js ≥ 20, pnpm 9 (`corepack enable`)
- Docker Desktop

## Quickstart

```bash
pnpm install              # also generates the Prisma client
cp .env.example .env      # Windows: copy .env.example .env
pnpm db:up                # starts PostgreSQL and waits until healthy
pnpm db:deploy            # applies migrations
pnpm dev                  # API → http://localhost:4000/api/v1  ·  Web → http://localhost:3000
```

Check it works: open http://localhost:4000/api/v1/health → `"status": "ok", "checks": { "database": "up" }`.
API docs: http://localhost:4000/docs

## Scripts

| Command                                | What it does                                               |
| -------------------------------------- | ---------------------------------------------------------- |
| `pnpm dev`                             | Run API and web in watch mode                              |
| `pnpm test`                            | Unit tests across the monorepo                             |
| `pnpm --filter api test:e2e`           | API end-to-end tests (needs `pnpm db:up`)                  |
| `pnpm lint` / `pnpm check-types`       | Lint / type-check everything                               |
| `pnpm build`                           | Production build                                           |
| `pnpm db:up` / `db:up:all` / `db:down` | Start Postgres / start Postgres + Neo4j + Redis / stop all |
| `pnpm db:generate`                     | Regenerate the Prisma client after editing `schema.prisma` |
| `pnpm db:migrate`                      | Create + apply a migration in development                  |
| `pnpm db:deploy`                       | Apply existing migrations                                  |
| `pnpm db:reset`                        | Drop, recreate and re-migrate the local database           |
| `pnpm db:studio`                       | Browse data in Prisma Studio                               |

## Continuous integration

Every pull request and every push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Job      | What it runs                                                         |
| -------- | -------------------------------------------------------------------- |
| `checks` | install → lint → type-check (strict) → unit tests → build            |
| `e2e`    | throwaway PostgreSQL 16 → `prisma migrate deploy` → end-to-end tests |

`main` is protected: changes land through pull requests, and both jobs must pass before merging.
Dependabot opens weekly update PRs, which go through the same checks.

## Project structure

```
apps/
  api/              NestJS API (modules: auth, workspaces, github, repositories, waitlist, health)
  web/              Next.js app (landing, auth, workspace app)
packages/
  database/         Prisma schema, migrations, generated client
  ui/               Shared React components
  eslint-config/    Shared lint config
  typescript-config/
infra/docker/       docker-compose for local Postgres / Neo4j / Redis
workers/            Ingestion + indexing workers (Phase 2)
docs/               Baseline, ADRs (docs/adr), deploy guide, part notes
```

## Troubleshooting

| Problem                                  | Fix                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| API exits with `Config validation error` | A required variable is missing in `.env` — compare with `.env.example`                     |
| `/health` returns 503                    | Postgres isn't running → `pnpm db:up`                                                      |
| `@prisma/client did not initialize`      | Run `pnpm db:generate`                                                                     |
| Hundreds of `Insert ␍` lint errors       | Line endings — the repo enforces LF via `.gitattributes`; run `git add --renormalize .`    |
| "Synapse is invite-only" on local signup | `SIGNUPS_OPEN=false` in `.env` — set it to `true`, or add your email to `SIGNUP_ALLOWLIST` |
| Port 5432 already in use                 | Stop the other Postgres, or change the port in compose + `DATABASE_URL`                    |
