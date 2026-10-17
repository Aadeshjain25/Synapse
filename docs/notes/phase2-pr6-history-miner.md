# Phase 2 · PR 6 — History miner (the "why")

**Branch:** `phase2/history-miner`

Mines a repository's GitHub history into the tables from PR 1 and extracts **candidate
decisions**: the reasons behind the code, linked to the lines they explain.

## What it reads (read-only, installation token)

Per pull request (newest updated first, up to 300 per sync):

| Data              | Endpoint                               | Cap        |
| ----------------- | -------------------------------------- | ---------- |
| PR                | `GET /repos/{o}/{r}/pulls?state=all…`  | 300 / sync |
| Changed files     | `GET …/pulls/{n}/files` (with hunks)   | 300 files  |
| Review comments   | `GET …/pulls/{n}/comments`             | 200        |
| Conversation      | `GET …/issues/{n}/comments`            | 100        |
| Commits           | `GET …/pulls/{n}/commits`              | 100        |
| Linked issues     | `GET …/issues/{k}` for "Fixes #k"      | 5 per PR   |

About 5 requests per PR, so a first sync of 300 PRs uses ~1,500 of the 5,000 requests/hour an
installation gets. Rate limits (403 with `x-ratelimit-remaining: 0`, or 429) become a retry.

**Incremental:** `repositories.history_synced_at` is the watermark; the next sync stops at the first
PR not updated since (with a 1-minute overlap). Rows are upserted by GitHub ids, so re-syncing
never duplicates anything.

## Candidate decisions (`decisions.ts`, deterministic, no LLM)

Only from **merged** PRs:

| Source           | Rule                                                                                   | Linked to                         |
| ---------------- | -------------------------------------------------------------------------------------- | --------------------------------- |
| `PULL_REQUEST`   | The PR's "Why / Motivation / Context / Background / Problem" section, else up to 3 sentences that explain a choice ("because", "to avoid", "instead of", "trade-off"…) | the 15 biggest changed files, with the changed line span from the diff hunks |
| `REVERT`         | `Revert "…"` titles / "Reverts acme/app#123": the reason in the body                  | same                              |
| `REVIEW_COMMENT` | Line comments ≥ 40 chars that argue for something (same keywords); bots and pure suggestions skipped | that exact path + line |

Every decision starts as `CANDIDATE` with a link to the evidence (`source_url`). Humans confirm or
reject them later (Phase 3 PR bot); confirmed/rejected decisions are never overwritten, and a
rejected one is never suggested again. Lockfiles, snapshots and build output are never linked.

## When it runs

- Automatically after a repository's **first successful scan**.
- `POST /workspaces/:w/repositories/:r/history/sync` (ADMIN+, 5/min) → background job.
- `GET  /workspaces/:w/repositories/:r/history` (MEMBER+) → `historySyncedAt`, `historySyncError`,
  PR count, decisions by status.
- Single PRs (`history-sync-pr` job) are wired to webhooks in PR 7.

## Migration

`20261018090000_history_sync`: `repositories.history_synced_at`, `repositories.history_sync_error`.

## GitHub App permissions needed

Repository permissions → **Contents: Read**, **Pull requests: Read**, **Issues: Read**,
**Metadata: Read**. If they're missing, the sync records a readable error
("GitHub denied access…") instead of failing silently.

## Tests

- Unit: `patch.spec.ts` (hunk ranges), `decisions.spec.ts` (why sections, sentences, reverts,
  review comments, template noise, linked issues).
- E2E: `history.e2e-spec.ts` against Postgres with fixture GitHub responses: rows stored, three
  kinds of decisions with line links, idempotent re-sync, incremental stop, status endpoint.
