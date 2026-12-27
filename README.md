# Synapse

[![CI](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml/badge.svg)](https://github.com/Aadeshjain25/Synapse/actions/workflows/ci.yml)

**Synapse – memory of your codebase for AI coding agents (Claude Code, Cursor).**
Live: [asksynapse.in](https://asksynapse.in)

## What it does

- **Hybrid code retrieval:** finds the files, functions, callers and tests a task needs, from a code graph plus the repository's git history.
- **MCP server:** gives Claude Code, Cursor and other MCP clients an edit map before they change code, and the reasons behind existing code.
- **GitHub PR bot:** posts a change-impact comment on pull requests (what the change touches, decisions involved, calls it breaks).
- **Public Ask pages:** explore any public repository at [asksynapse.in/github](https://asksynapse.in/github), no sign-up.

## How retrieval works

1. **Code graph.** An AST pipeline (TypeScript, JavaScript, Python, Vue, Svelte) extracts symbols, imports and calls into a code graph in PostgreSQL. Tests are matched to the code they cover.
2. **Signals.** A task is ranked by several independent lists: names and paths, BM25 full text, computed in the API (identifiers split, plus comments and strings), and git history (past changes and files that change together).
3. **Fusion.** The lists are combined with reciprocal rank fusion. Retrieval is deterministic: no LLM call, so results are fast and debuggable. One MCP tool, `review_change`, does call an LLM (an AI review of a diff).
4. **Optional vector search.** Function-level chunks embedded locally with `jina-embeddings-v2-base-code` (transformers.js / ONNX), fused as one more list. Behind the `SEMANTIC_SEARCH` feature flag, off by default (see results).

## MCP server

11 tools: `plan_change`, `why`, `blast_radius`, `check_change`, `tests_for`, `find_existing`, `read_code`, `repo_map`, `show_pattern`, `review_change`, `list_repositories`.
OAuth 2.1 for clients. Listed on the MCP Registry as `io.github.Aadeshjain25/synapse`.

## Results (internal evaluations)

- **180 real bugs:** pointing at 3 of the functions a change touched finds the buggy one 76% of the time, against 50% for 3 random picks. Simply taking the 3 biggest edits does equally well (77%), so this is a useful heuristic, not evidence for the code graph. Details: [`docs/accuracy-baseline.md`](docs/accuracy-baseline.md).
- **Agent benchmark** with headless Claude Code (Sonnet; 7 tasks, 2 runs each): −58% tokens / −48% cost on a small untuned repo, −28% / −25% on a larger repo.
- **Vector search** on 190 held-out bug reports (hoppscotch, hono, zod, express, flask): fixed file in the top 3 went from 60.0% (keyword) to 64.7% (hybrid). On a separate 65-case dev set (fastify, axios, requests) there was no gain, so it stays off by default. Code: [`apps/api/src/eval/issues`](apps/api/src/eval/issues).
- **Git-history replay** over 8 repos (17.6k file changes): files fixed 2+ times in 180 days were 2.7× more likely to need another fix within 60 days. That's used as a warning in the MCP done-check.

## Architecture

```mermaid
flowchart LR
  U[Browser] --> W[Next.js web · apps/web]
  W -->|"/api/v1 proxy"| API[NestJS API · apps/api]
  A[Claude Code / Cursor] -->|MCP · OAuth 2.1| API
  GH[GitHub App] -->|webhooks| API
  API -->|PR comments| GH
  API --> PG[(PostgreSQL: code graph, history, accounts)]
  API --> Q[pg-boss job queue in PostgreSQL]
  Q --> S[Scan workers: parse, code graph, history]
  S --> PG
  API -. public Ask pages only .-> G[Gemini Flash-Lite answer check]
```

## Tech stack

TypeScript, Next.js, NestJS, PostgreSQL, Prisma, pg-boss, MCP, OAuth 2.1, transformers.js, GitHub Actions, Jest.
717 test cases across 118 test files (unit, integration and e2e against a real PostgreSQL in CI).

## Repository structure

```
apps/
  api/                NestJS API: modules (auth, workspaces, scans, history, mcp, pr-bot, review,
                      public-repos, billing, oauth, …), src/eval benchmarks
  web/                Next.js app: landing, auth, workspace app, public repo pages
packages/
  database/           Prisma schema and migrations
  ui/                 Shared React components
  eslint-config/      Shared lint config
  typescript-config/  Shared tsconfig
infra/docker/         docker-compose for local PostgreSQL (plus optional services)
scripts/              Agent benchmark, local webhook proxy
docs/                 ADRs, deploy guide, accuracy baseline, build notes
```

## Getting started locally

Requirements: Node.js ≥ 20, pnpm 9 (`corepack enable`), Docker.

```bash
pnpm install              # also generates the Prisma client
cp .env.example .env      # Windows: copy .env.example .env
pnpm db:up                # starts PostgreSQL and waits until healthy
pnpm db:deploy            # applies migrations
pnpm dev                  # API → http://localhost:4000/api/v1 · web → http://localhost:3000
```

| Command                                      | What it does                                            |
| -------------------------------------------- | ------------------------------------------------------- |
| `pnpm test`                                  | Unit tests across the monorepo                          |
| `pnpm --filter api test:e2e`                 | API end-to-end tests (needs `pnpm db:up`)               |
| `pnpm lint` / `pnpm check-types`             | Lint / type-check everything                            |
| `pnpm build`                                 | Production build                                        |
| `pnpm db:migrate` / `db:reset` / `db:studio` | Create a migration / reset the database / Prisma Studio |

GitHub App, payments and email settings are optional locally; see [`.env.example`](.env.example) and [`docs/deploy.md`](docs/deploy.md).

## License

[AGPL-3.0](LICENSE).

## Author

Aadesh Jain · [github.com/Aadeshjain25](https://github.com/Aadeshjain25) · [linkedin.com/in/aadeshjain25](https://linkedin.com/in/aadeshjain25)
