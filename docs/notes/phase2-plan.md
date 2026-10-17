# Phase 2 · Code graph + history (plan & notes)

**Status:** code complete (PRs 2–8 written and tested; see the per-PR notes) · **Dates:** 20 Oct – 2 Nov 2026 · **Goal:** connect a repo → every file shows its story (owners,
linked PRs, decisions), its callers, and cleanup findings (dead code, duplicates).

Why this phase matters: Synapse is your team's memory, for humans and AI agents. The graph gives
exact locations (files, lines, callers); the history gives the **why**. Together they power the
PR bot (Phase 3), `plan_change` for AI agents and why lookup (Phase 4).
See [ADR 0007](../adr/0007-code-graph-and-team-memory-in-postgres.md).

## Principles

- Locations come from the deterministic AST graph, never from an LLM.
- Everything cited (file:line, PR #, commit). "Not sure" beats guessing.
- Read-only on customer code; source contents are never stored.
- Small PRs, one per change, CI green before the next.

## PR plan

| PR | Branch                    | Scope                                                                                     | Done when                               |
| -- | ------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------- |
| 0  | `feat/landing-why-copy`   | Landing copy: "Every line knows why it exists. No blame. Just context."                    | Live on asksynapse.in                    |
| 1  | `phase2/schema`           | Prisma models + migration for graph, findings, history, decisions; ADR 0007; this note    | Migration runs in CI; all tests green   |
| 2  | `phase2/scan-queue`       | BullMQ queue + worker (Redis), ScanService, "Scan now" + scan on install                  | Job moves a scan QUEUED → SUCCEEDED      |
| 3  | `phase2/repo-fetch`       | Tarball via installation token; safe extract (size/path limits); skip node_modules/build  | Files listed for a real repo             |
| 4  | `phase2/ts-parser`        | TypeScript compiler API: symbols, imports, calls → `code_symbols`, `symbol_edges`         | Counts match on the Synapse repo itself |
| 5  | `phase2/cleanup-scan`     | Fingerprints, duplicates, dead code (allowlist + confidence) → `findings`                 | Sensible findings on our repo            |
| 6  | `phase2/history-miner`    | PRs, reviews, commits, issues, reverts → history tables + candidate decisions             | File → PRs → reasons in the DB           |
| 7  | `phase2/webhook-resync`   | `push` / `pull_request` webhooks → incremental rescan + history upsert                     | A new commit updates the graph           |
| 8  | `phase2/explore-ui`       | Explore page: tree, file story, callers, findings                                         | Demo-able in a 60-second video           |

## Data model (PR 1)

Scan-scoped (one commit, deleted together):

- `source_files`: path, language, LOC, size, content hash
- `code_symbols`: name, qualified name, kind, start/end line, exported, fingerprint, token count
- `symbol_edges`: CALLS / EXTENDS / IMPLEMENTS / REFERENCES between symbols
- `file_imports`: file → file imports (external packages are not edges)
- `findings`: DEAD_CODE / DUPLICATE / API_CALL with confidence, related symbol, similarity
- `scans.stats`: counts written when a scan finishes

Repository-scoped (survive rescans, upserted by GitHub ids):

- `pull_requests` (+ `reverts_number`), `pull_request_files`, `review_comments`, `commit_refs`,
  `issue_refs`, `pull_request_issues`
- `decisions`: summary, rationale, source, status (CANDIDATE / CONFIRMED / REJECTED), evidence URL
- `decision_links`: path + optional line range + symbol name

## Dead-code allowlist (PR 5)

Not dead even with zero callers: Next.js `app/**/page|layout|route|loading|error|not-found` files and
`generateMetadata`/`metadata` exports, NestJS controllers/providers/modules and decorated members
(`@Get`, `@Injectable`, …), `main.ts`, test files, config files (`*.config.*`), files reachable via
dynamic `import()`, and exports of published packages. Findings carry HIGH / MEDIUM / LOW confidence.

## Unnecessary API calls (later in the cleanup scan)

Static heuristics only at first: the same fetch/HTTP call repeated in one request path, calls inside
loops (N+1), responses never used, missing caching. Runtime detection waits for observability.

## Decisions taken

- Queue: **pg-boss** on Postgres ([ADR 0008](../adr/0008-background-jobs-on-pg-boss.md)).
- Retention: graphs of the last **3** successful scans per repository.
- Beta limits: 5,000 source files, 50 MB of source, 512 KB per file, 150 MB download.

## Per-PR notes

[PR 2](phase2-pr2-scan-queue.md) · [PR 3](phase2-pr3-repo-fetch.md) ·
[PR 4](phase2-pr4-ts-parser.md) · [PR 5](phase2-pr5-cleanup-scan.md) ·
[PR 6](phase2-pr6-history-miner.md) · [PR 7](phase2-pr7-webhook-resync.md) ·
[PR 8](phase2-pr8-explore.md)
