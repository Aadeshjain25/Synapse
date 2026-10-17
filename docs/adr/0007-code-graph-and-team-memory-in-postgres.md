# 0007 · Code graph and team memory live in Postgres

**Status:** Accepted (Phase 2, PR 1)

## Context

Phase 2 turns a connected repository into a code graph (files, symbols, imports, calls) and mines
its GitHub history (PRs, reviews, commits, issues, reverts) into **decisions**: the "why" behind the
code. Everything later depends on this data: the cleanup scan (dead code, duplicates), the PR bot,
`plan_change` for AI agents, and why lookup.

We need it to be correct, cheap to run on the free tier, and isolated per workspace.

## Decision

- **One database.** The graph lives in Postgres as edge tables (`symbol_edges`, `file_imports`) and
  is queried with indexes and recursive CTEs. Neo4j is only added if real queries prove too slow.
- **The graph belongs to a scan.** `source_files`, `code_symbols`, `symbol_edges`, `file_imports` and
  `findings` all hang off a `Scan` (one commit). A new scan never mutates an old one; old scans are
  deleted with one cascade.
- **History belongs to the repository.** `pull_requests`, `pull_request_files`, `review_comments`,
  `commit_refs`, `issue_refs` survive rescans and are upserted by GitHub identifiers, so re-syncing
  is idempotent.
- **Decisions are linked by path + lines (+ symbol name), not by scan.** A decision outlives rescans
  and refactors. `status` is `CANDIDATE` (mined), `CONFIRMED` (a human approved it) or `REJECTED`
  (kept so we never re-suggest it). Only humans confirm; AI only drafts.
- **Locations are deterministic.** Lines, callers, dead code and duplicates come from AST parsing,
  never from an LLM. `CodeSymbol.fingerprint` (hash of the normalised AST) finds exact duplicates;
  `tokenCount` lets near-duplicate search skip tiny functions.
- **Tenancy is unchanged.** Every new row is reachable from a `Workspace` through `Repository` or
  `Scan`, so the existing workspace guards and scoped queries keep working.
- **No source code is stored.** Files keep path, size, LOC and a SHA-256 content hash only.
- The model is `CodeSymbol`, not `Symbol`, so the generated type doesn't shadow JavaScript's `Symbol`.

## Consequences

- Graph queries stay simple SQL; one backup, one connection pool, no extra service to pay for.
- Each scan writes a full snapshot (more rows). Incremental scans can reuse unchanged files later
  via `contentHash`; retention keeps only the last few scans per repository.
- Line-based decision links can drift when code moves; `symbolName` re-anchors them, and drift
  detection is a Phase 5 feature.
