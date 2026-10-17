# 0008 · Background jobs run on pg-boss (Postgres)

**Status:** Accepted (Phase 2, PR 2)

## Context

Scans take minutes, history sync makes thousands of GitHub calls, and from Phase 3 every pull
request triggers a bot job that must be retried on failure and must never run twice. We need a
real queue (retries, deduplication, scheduling) but we run on free tiers with no budget for
another service.

Options considered: BullMQ + Redis (Upstash), pg-boss (Postgres), the `scans` table as a queue.

## Decision

- **pg-boss v10** on our existing Postgres, in its own `pgboss` schema (Prisma manages `public`).
- The rest of the app only sees a small **`JobQueue` interface** (`enqueue`, `process`), injected
  with the `JOB_QUEUE` token. Swapping to BullMQ later changes one provider.
- Every job is enqueued with a **`singletonKey`** and queues use the **`stately`** policy: at most
  one waiting and one running job per key (a scan id, a repository id).
- Payloads carry ids only; workers re-read state from the database and **claim work atomically**
  (`UPDATE … WHERE status = 'QUEUED'`), so a duplicate delivery is harmless.
- Scans record their own failure (`FAILED` + readable error) and are not retried automatically.
- On boot the runner marks scans stuck in `RUNNING` for 30+ minutes as `FAILED` and re-enqueues
  every `QUEUED` scan.
- Off in tests (`NODE_ENV=test`) unless `JOBS_ENABLED=true`. Poll interval `JOBS_POLL_SECONDS`
  (default 15 s), pool size `JOBS_MAX_CONNECTIONS` (default 3).

## Consequences

- No new service, credentials or bill; jobs survive restarts.
- Polling keeps the database awake (Neon free tier compute). Acceptable now; revisit with a paid
  plan or a separate worker.
- On the free Render instance the worker shares memory with the API, so scans run one at a time
  with hard size limits. With the first paying customer: a separate Render background worker
  running the same code.
