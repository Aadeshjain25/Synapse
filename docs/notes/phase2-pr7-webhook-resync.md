# Phase 2 · PR 7 — Webhook re-sync + graph retention

**Branch:** `phase2/webhook-resync`

Synapse now stays up to date by itself.

## Webhooks (`GithubWebhooksService`)

| Event          | When                                                           | Does                                                            |
| -------------- | -------------------------------------------------------------- | --------------------------------------------------------------- |
| `push`         | to the repository's **default branch** (not deletions)         | rescans every workspace's copy (`scans.request`, trigger `WEBHOOK`) |
| `pull_request` | `opened`, `edited`, `closed` (incl. merged), `reopened`, `synchronize`, `ready_for_review` | queues `history-sync-pr` for that PR (stored + decisions)  |

- Only repositories that are `ACTIVE` and connected through an `ACTIVE` installation with that
  GitHub installation id are touched.
- Bursts are cheap: scans are deduplicated (a pending scan is reused) and PR jobs use
  `singletonKey = repositoryId:number`.
- Same guarantees as before: HMAC-verified, idempotent per delivery id.

## Retention

- After every successful scan only the **newest 3 graphs** per repository are kept; older scans
  keep their row and `stats` (for history) but their files/symbols/edges/imports/findings are deleted.
- A **failed** scan's half-written graph is deleted immediately.

## GitHub App settings to change (once)

GitHub → Settings → Developer settings → GitHub Apps → **synapse-code-intelligence**:

1. **Permissions → Repository**: Contents **Read**, Pull requests **Read**, Issues **Read**,
   Metadata **Read**. Save. (Installations must accept the new permissions: GitHub emails the
   installer; or open the installation and click "Review request".)
2. **Subscribe to events**: tick **Push** and **Pull request**. Save.

Do the same on the dev app (`SynapseDevApp`) if you test locally.

## Tests

- Unit: push to default branch → scans for every connected copy; other branches/deletions
  ignored; merged PR → `history-sync-pr`; irrelevant PR actions ignored; retention keeps 3;
  failed scan purged.
- E2E: purge removes a scan's graph but keeps the scan row.
