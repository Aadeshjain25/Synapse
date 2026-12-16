# Synapse

[![CI](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml/badge.svg)](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml)

**Codebase memory for Claude Code and Cursor.** Synapse maps your repository (code graph, PR and commit
history, the decisions behind the code) and gives AI coding agents the few files, lines and reasons they
need before they edit, over MCP.

> Status: live with open sign-ups and paid plans. Languages: TypeScript, JavaScript, Python, Vue and Svelte.
> History of the early phases: [`docs/baseline.md`](docs/baseline.md).

**Try it on any public repo, no signup:** [asksynapse.in/github](https://asksynapse.in/github). Ask where a feature lives, how a flow works, which tests cover it or what's unused.

**Live:** [asksynapse.in](https://asksynapse.in) · Changelog: [`CHANGELOG.md`](CHANGELOG.md) · Security reports: [`/.well-known/security.txt`](https://asksynapse.in/.well-known/security.txt)

## What it does

| Surface | What you get |
| --- | --- |
| **MCP server** (Claude Code, Cursor) | `plan_change`: an edit map for a task (files and line ranges, callers, the pattern to copy, decisions not to break, tests to run). `why`: the decisions behind a line, dated, with a warning when the lines changed after the decision. `blast_radius`, `check_change`, `tests_for`, `find_existing`, `read_code`, `repo_map`. |
| **PR bot** | One context comment per pull request: what it touches, decisions involved, cleanup nearby, and an X-ray chart when a change breaks a call. |
| **Cleanup scan** | Dead code, duplicates and wasteful calls (database calls in loops), each with a confidence level. Published packages' public API and framework conventions aren't flagged. |
| **Public repo pages** | `/github/<owner>/<repo>`: map, Ask, cleanup and files for any public repo. |

Everything at query time is deterministic: no LLM call, so answers are fast and cost nothing per query.

## How it finds the right code

1. **Scan:** each file is parsed into symbols (functions, classes, methods with line ranges), imports and call edges, then joined into a code graph in Postgres.
2. **History:** merged PRs and commits are mapped to the files and lines they touched; decisions are extracted from PR descriptions and kept with git blame dates.
3. **Rank:** a task is matched by several independent signals (names and paths, BM25 full text over identifiers, comments and strings, past changes and files that change together) and combined with reciprocal rank fusion.

### Evaluation: can it find the fixed file from a bug report?

Frozen benchmark of real closed GitHub issues whose fix commit says "Fixes #N". Given only the report, is the
file the fix changed in Synapse's top results? The graph is rebuilt at the fix's parent commit. Code:
[`apps/api/src/eval/issues`](apps/api/src/eval/issues).

Test set: 190 reports from hoppscotch, hono, zod, express and flask, frozen before any embedding work and never
used for tuning. Dev set (tuning only): 65 reports from fastify, axios and requests.

| Test set (190) | Top 1 | Top 3 | Top 5 |
| --- | --- | --- | --- |
| Random file | 1–3% | 3–9% | |
| Keyword + graph + history (shipped) | 37.4% | 60.0% | 67.4% |
| + local code embeddings (fused) | 38.9% | 64.7% | 71.1% |
| Embeddings alone | 42.1% | 60.0% | |

Embeddings (open-source `jina-embeddings-v2-base-code`, run locally, one chunk per function) helped on
symptom-style reports but not on the dev set (top 3: 69.2% → 67.7%), so they stay behind the
`SEMANTIC_SEARCH` flag, off by default.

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
  api/              NestJS API (modules: auth, workspaces, github, repositories, scans, history,
                    mcp, pr-bot, public-repos, billing) + src/eval (benchmarks)
  web/              Next.js app (landing, auth, workspace app)
packages/
  database/         Prisma schema, migrations, generated client
  ui/               Shared React components
  eslint-config/    Shared lint config
  typescript-config/
infra/docker/       docker-compose for local Postgres / Neo4j / Redis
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
