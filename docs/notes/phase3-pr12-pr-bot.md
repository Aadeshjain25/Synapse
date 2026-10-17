# Phase 3 · PR 12 · PR bot

Synapse now comments on pull requests with the context a reviewer needs. It
keeps **one** comment per PR and edits it on every push, so it never spams.

## What the comment shows

- **Risk:** Low, Medium or High, with every reason spelled out. Reasons cover
  size, files that depend on the change, removed code still in use, sensitive
  areas (auth, payments, schema, security, config), and files with past fixes
  or reverts.
- **Why this code is the way it is:** decisions linked to the touched files.
  Decisions on the exact changed lines come first, then confirmed ones (✓).
- **What this change can break:** changed or removed functions, plus every
  caller _outside_ the PR (file and line).
- **Worth a look**, checked on the PR's head commit, read live from GitHub and
  never stored:
  - a changed function identical to an existing one ("reuse it?")
  - a network or database call inside a loop (N+1)
  - a new export that nothing uses yet
  - a touched file that already has unused exports
- **History of these files:** fix PRs and reverts that touched them before.
- **Tests to run:** tests that import the touched files, plus tests in the PR.
- **Who knows this code:** merged-PR authors, without the PR's own author.
  No @-mentions, so nobody gets pinged.
- **Split suggestion** for big PRs (more than 12 files or 500 lines): the
  change grouped by area, with data and shared code first.
- A link back to the repository in Synapse.

## How it works

- **Trigger:** the `pull_request` webhook with action `opened`, `reopened`,
  `synchronize` or `ready_for_review` enqueues a `pr-review` job.
  - If several workspaces connect the same GitHub repo, the bot runs once,
    for the oldest connection that has the bot on.
  - Drafts and closed PRs are skipped.
- **Idempotent:** the `pr_reviews` table stores the head SHA and the comment
  id. A re-delivery for the same commit does nothing. A new commit edits the
  same comment. If someone deleted the comment, a new one is posted.
- **Facts only:** everything comes from the deterministic code graph (latest
  successful scan) and the synced history. No AI is involved yet.
- **Missing permission:** if GitHub answers 403/404, the review is saved
  without a comment and a warning is logged, instead of retrying forever.

## Settings

- On by default for every repository.
- Admins switch it per repository with the **PR bot ON/OFF** button on the
  repository page (`PATCH /repositories/:id { prBotEnabled }`).

## GitHub App (one-time, required)

1. Permissions: **Pull requests: Read and write**. The bot creates and edits
   its comment through the issues comments API, which this permission covers
   for PRs.
2. Subscribe to events: **Pull request** (already on for history sync).
3. Accept the updated permissions on each installation (GitHub emails the
   owner).

## Data

- Migration `20261019090000_pr_bot_mcp`:
  - `repositories.pr_bot_enabled`
  - `pr_reviews` table
  - `api_tokens` table (used by the MCP server in the next PR)

## Tests

- Unit: hunk parsing, risk scoring and reasons, sensitive areas, split
  grouping, comment rendering (no @-mentions), webhook enqueue rules.
- e2e: real scanned mini repo plus history, GitHub mocked. Covers posting,
  same-SHA skip, edit-in-place on a new push, no-permission handling, and the
  per-repository switch.
