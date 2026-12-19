# Synapse API

The NestJS API behind [Synapse](https://asksynapse.in): REST under `/api/v1`, the MCP endpoint for AI
coding agents, GitHub App webhooks, and the background jobs that scan repositories. Swagger docs are served
at `/docs`.

## Main modules (`src/modules`)

| Module                       | What it does                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `auth`, `oauth`              | Cookie sessions with rotating refresh tokens, GitHub sign-in; OAuth for MCP clients |
| `workspaces`, `repositories` | Multi-tenant workspaces, members and roles, connected repositories                  |
| `github`                     | GitHub App installations and HMAC-verified webhooks                                 |
| `scans`                      | Scan pipeline: parse files, build the code graph, cleanup findings                  |
| `history`                    | PR and commit history, decisions linked to code                                     |
| `mcp`                        | MCP server tools (`plan_change`, `why`, `blast_radius`, …) and ranking              |
| `review`, `pr-bot`           | Pull-request context comments and change-impact analysis                            |
| `public-repos`               | Public `/github/<owner>/<repo>` pages and their Ask answers                         |
| `billing`, `plans`           | Plans and Razorpay payments                                                         |

Also: `admin`, `explore`, `health`, `notifications`, `onboarding`, `waitlist`. Benchmarks live in `src/eval`.

## Run locally

From the repository root:

```bash
pnpm install              # also generates the Prisma client
cp .env.example .env      # Windows: copy .env.example .env
pnpm db:up                # starts PostgreSQL (Docker)
pnpm db:deploy            # applies migrations
pnpm --filter api dev     # API → http://localhost:4000/api/v1
```

Health check: http://localhost:4000/api/v1/health

## Scripts (`apps/api/package.json`)

| Command                                                 | What it does                                             |
| ------------------------------------------------------- | -------------------------------------------------------- |
| `pnpm --filter api dev`                                 | Watch mode                                               |
| `pnpm --filter api build` / `start:prod`                | Production build / run `dist/main`                       |
| `pnpm --filter api test`                                | Unit tests (Jest)                                        |
| `pnpm --filter api test:e2e`                            | End-to-end tests against PostgreSQL (needs `pnpm db:up`) |
| `pnpm --filter api lint` / `check-types`                | ESLint / TypeScript                                      |
| `pnpm --filter api eval:issues -- <clone> <cases.json>` | Bug-report retrieval benchmark (`src/eval/issues`)       |
