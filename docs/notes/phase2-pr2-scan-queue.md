# Phase 2 · PR 2 — Job queue + scan worker

**Branch:** `phase2/scan-queue` · **Decision:** [ADR 0008](../adr/0008-background-jobs-on-pg-boss.md)

## What it adds

- `core/jobs/`: the `JobQueue` interface, `PgBossJobQueue` (pg-boss v10, `stately` policy,
  one job at a time per worker) and `DisabledJobQueue` (tests / `JOBS_ENABLED=false`).
- `modules/scans/`:
  - `ScansService`: request a scan (deduplicated: returns the pending scan), list, get.
  - `ScanRunnerService`: the worker. Claims a `QUEUED` scan atomically, runs the pipeline steps
    in order, records `SUCCEEDED` + `stats` or `FAILED` + a readable error. Recovers after restarts.
  - `pipeline/scan-context.ts`: `ScanStep` + `ScanContext`. Later PRs add steps (fetch, parse,
    analyse) to `SCAN_STEPS` in `scans.module.ts`.
- Connecting a repository now hands its first scan to the worker (after the transaction commits).

## API

| Method | Route                                                          | Role    |
| ------ | -------------------------------------------------------------- | ------- |
| POST   | `/workspaces/:workspaceId/repositories/:repositoryId/scans`    | MEMBER+ |
| GET    | `/workspaces/:workspaceId/repositories/:repositoryId/scans`    | MEMBER+ |
| GET    | `/workspaces/:workspaceId/repositories/:repositoryId/scans/:id`| MEMBER+ |

`POST` is limited to 10/min per IP and returns the existing scan when one is queued or running.

## Environment

`JOBS_ENABLED` (default on, off in tests), `JOBS_POLL_SECONDS` (15), `JOBS_MAX_CONNECTIONS` (3).
pg-boss creates its `pgboss` schema on first start; nothing to run by hand.

## Tests

Unit: `scans.service.spec.ts`, `scan-runner.service.spec.ts`, connect → enqueue.
E2E: `scans.e2e-spec.ts` (queue, dedupe, tenant isolation, 404s).
