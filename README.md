# Synapse

[![CI](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml/badge.svg)](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml)

**Engineering intelligence platform.** Synapse builds a persistent, evidence-backed understanding of a
software system — its code, history, changes and (later) production behaviour — and answers questions
about it with citations.

> Status: Phase 1 (Foundation) — see [`docs/baseline.md`](docs/baseline.md).

## Stack

| Layer | Tech |
|---|---|
| Web | Next.js 16, React 19 (`apps/web`) |
| API | NestJS 11 (`apps/api`) — REST under `/api/v1`, Swagger at `/docs` |
| Data | PostgreSQL 16 + Prisma 6 (`packages/database`) — source of truth |
| Later | Neo4j (code graph), Redis + BullMQ (background jobs) |
| Tooling | pnpm workspaces, Turborepo, Jest, ESLint, Prettier |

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

| Command | What it does |
|---|---|
| `pnpm dev` | Run API and web in watch mode |
| `pnpm test` | Unit tests across the monorepo |
| `pnpm --filter api test:e2e` | API end-to-end tests (needs `pnpm db:up`) |
| `pnpm lint` / `pnpm check-types` | Lint / type-check everything |
| `pnpm build` | Production build |
| `pnpm db:up` / `db:up:all` / `db:down` | Start Postgres / start Postgres + Neo4j + Redis / stop all |
| `pnpm db:generate` | Regenerate the Prisma client after editing `schema.prisma` |
| `pnpm db:migrate` | Create + apply a migration in development |
| `pnpm db:deploy` | Apply existing migrations |
| `pnpm db:reset` | Drop, recreate and re-migrate the local database |
| `pnpm db:studio` | Browse data in Prisma Studio |

## Continuous integration

Every pull request and every push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Job | What it runs |
|---|---|
| `checks` | install → lint → type-check (strict) → unit tests → build |
| `e2e` | throwaway PostgreSQL 16 → `prisma migrate deploy` → end-to-end tests |

`main` is protected: changes land through pull requests, and both jobs must pass before merging.
Dependabot opens weekly update PRs, which go through the same checks.

## Project structure

```
apps/
  api/              NestJS API (modules: auth, users, organizations→workspaces, github, repositories, health)
  web/              Next.js app
packages/
  database/         Prisma schema, migrations, generated client
  ui/               Shared React components
  eslint-config/    Shared lint config
  typescript-config/
infra/docker/       docker-compose for local Postgres / Neo4j / Redis
workers/            Ingestion + indexing workers (Phase 2)
docs/               Baseline, ADRs, architecture
```

## Troubleshooting

| Problem | Fix |
|---|---|
| API exits with `Config validation error` | A required variable is missing in `.env` — compare with `.env.example` |
| `/health` returns 503 | Postgres isn't running → `pnpm db:up` |
| `@prisma/client did not initialize` | Run `pnpm db:generate` |
| Hundreds of `Insert ␍` lint errors | Line endings — the repo enforces LF via `.gitattributes`; run `git add --renormalize .` |
| Port 5432 already in use | Stop the other Postgres, or change the port in compose + `DATABASE_URL` |
