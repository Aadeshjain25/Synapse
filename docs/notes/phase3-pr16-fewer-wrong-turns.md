# Phase 3 · PR 16 · Fewer wrong turns for AI agents

The most expensive waste isn't reading. It's a **wrong attempt**: write, run
tests, fail, read again, rewrite. These three tools help an agent get it right
the first time.

| Tool           | What the agent gets                                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repo_map`     | One screen on an unfamiliar repo: main areas (big folders split, small ones kept whole) with their most used code, entry files, API routes and pages, the most used code overall, where tests live, and the stack spotted from file conventions. Replaces minutes of listing folders. |
| `show_pattern` | "How does this repo do X?" The best real example (preferring one that's actually used), its definition, up to 3 places it's used with two lines of context each, and related code. The agent copies the house pattern instead of inventing one.                                       |
| `check_change` | Pass the `git diff`. It flags the problems listed below and the tests to run.                                                                                                                                                                                                         |

## What check_change flags

- **Removed code still used elsewhere:** a declaration that was removed, or the whole file deleted, while other code still calls it. Lists the call sites (file:line) outside the change.
- **Changed signatures:** a declaration line that changed, with the callers outside the change that may need updating.
- **Decisions the change touches:** only decisions linked to the changed lines.
- **What the change adds:**
  - Functions identical to existing ones.
  - Database or network calls inside loops.
  - New exports that nothing uses.
- **Tests to run:** same-name tests and importers, tests one import away, and new test files in the diff.

To check what a change adds, Synapse rebuilds each changed file: it takes the scanned version (read live from GitHub, never stored) and applies the diff's hunks. If the diff was made against a different version, it says so and skips those checks for that file. Added files are parsed straight from the diff.

## Shared with the PR bot

The checks on added code (duplicates, calls in loops, unused exports) moved from `pr-review.service.ts` into `pr-bot/changed-code.ts`. The PR bot and `check_change` now run the same code. `MIN_DUPLICATE_TOKENS` replaces the old `PR_REVIEW_LIMITS.minDuplicateTokens`.

## Instructions

`initialize` now also says to call:

- `repo_map` once in a new repository,
- `show_pattern` to follow existing patterns,
- `check_change` before finishing.

## Tests

- **Unit:**
  - Diff parsing: modified, added, deleted and renamed files, CRLF line endings, and "\ No newline".
  - Applying hunks: a match, a mismatch, and pure insertions.
  - Repo map: area grouping, plus the full map output.
- **e2e:**
  - `repo_map`.
  - `show_pattern`: an example with its usage, and no match.
  - `check_change`: changed signature with an outside caller, confirmed decision, duplicate of `sumTotals`, `findUnique` in a loop, unused new export, tests, bad input, and a diff that doesn't match the scan.

## PR 17 · Fixes from the first real Claude Code run

Using the tools on our own repository showed four problems. All four are fixed:

- **`why` blamed an unrelated PR.** PR #36 (MCP) was linked to `token.service.ts` L1–60 because it edited most of the file. Unconfirmed links longer than 40 lines now appear under "PRs that changed most of this file (not specific to any line)", after the decisions and the commit for the line. `plan_change` ignores them.
- **`plan_change` listed 8 files**, because many files mention "token". Files scoring under 40% of the best match are now dropped. When some files match two or more of the task's words, a file matching only one now stays only if it imports one of those files. The entry point must be on the list or reach the best match within two imports, so an unrelated controller is never promoted.
- **`show_pattern` picked `HISTORY_LIMITS`** (a page cap) for "rate limit an endpoint". It now also searches synonyms at a discount (rate → throttle, endpoint → controller). Examples used from controllers or routes rank higher for endpoint questions, so `CREDENTIAL_LIMIT` wins.
- **End-to-end tests were missed** (`check_change` said "No tests cover these files"). Tests that call routes over HTTP don't import the code. Now `test/auth.e2e-spec.ts` is matched to files under `…/auth/` by name, unless the name is generic like `app` or `utils`.
