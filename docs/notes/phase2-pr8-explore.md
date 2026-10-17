# Phase 2 · PR 8 — Explore (API + UI)

**Branch:** `phase2/explore-ui`

The first screen that shows Synapse's value: open a repository and every file tells its story.

## API (`modules/explore`, all MEMBER+, workspace-scoped, 404 for outsiders)

| Route                                                         | Returns |
| ------------------------------------------------------------- | ------- |
| `GET /workspaces/:w/repositories/:r/explore`                  | latest successful scan, latest scan of any status, findings by type, PR/decision counts, history sync status |
| `GET …/explore/files`                                         | every source file of the latest scan with LOC, symbol and finding counts |
| `GET …/explore/file?path=…`                                   | the file's story (below) |
| `GET …/explore/findings?type=&confidence=`                    | cleanup findings, highest confidence first (max 500) |

A file's story:

- **Why this code exists**: decisions linked to the path (confirmed first), with rationale, line
  range and the PR/review they came from.
- **Who knows this**: authors of merged PRs touching the file, by count. Framed as "no blame,
  just context".
- **Used by** (blast radius): symbols in other files that call/reference this file's symbols.
- **Uses / imported by**: file dependencies.
- **Symbols**: kind, lines, how many symbols use each one.
- **Cleanup**: findings in this file.
- **Recent changes**: the latest PRs touching it.

The graph comes from the newest successful scan; history and decisions come from the repository
(they survive rescans).

## UI

- `/workspaces/:w/repositories/:r` (repository names in the list now link here; also "Explore"
  in the row menu).
- Header: scan status (polls every 4 s while a scan is queued/running), files/symbols/connections,
  commit, PR/decision counts, failure and history-sync errors. **Scan now** (members) and
  **Sync history** (admins).
- **Explore** tab: filterable folder tree (single-child folders collapsed, finding counts per
  file) + the file story; the selected file is in the URL (`?file=`), so links are shareable.
- **Cleanup** tab: counts per type (click to filter), confidence filter, findings with jump-to-file.
- Empty states for "no scan yet" and "mapping your code…".

Verified end to end locally: real API + Postgres + `next start`, Synapse's own repository scanned
(259 files, 850 symbols, 1,536 connections), screenshots on desktop and mobile.

## Tests

- API e2e `explore.e2e-spec.ts`: overview, files, file story (decision, owner, PR, importedBy,
  symbol usage, findings), 404 for unknown paths, filters + validation, tenant isolation.
- Web unit `file-tree.test.ts`: nesting/order, collapsed chains, counts, filtering.
