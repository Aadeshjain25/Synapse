# Phase 3 · PR 18 · Freshness: answers say how current they are

The top complaint about context tools (including Unblocked) is stale answers: "loses track of recent changes". Synapse now knows how current each answer is, says so, and reads changed files fresh.

## Every answer is stamped

Each MCP answer that came from a scan ends with one line:

- `Synapse scan a1b2c3d of main, 12 min ago · up to date with your HEAD.`
- `⚠ Synapse scan a1b2c3d of main, 2 h ago is 3 commits behind your HEAD. Changed since: src/auth/token.service.ts, … Code quoted from those files above is read at your HEAD; …`
- `⚠ … Your HEAD isn't on GitHub yet (not pushed), so local changes aren't visible here: pass git diff to check_change.`

## `head`: answers at the agent's commit

`plan_change`, `read_code`, `why`, `blast_radius` and `check_change` take an optional `head`, the output of `git rev-parse HEAD`. Synapse compares the scanned commit with it using GitHub's compare API, cached for a minute, and gets the commits between them and the changed files. Then:

- **`read_code`** re-parses changed files at HEAD, so outlines and functions have current line numbers. Usage counts still come from the scan. Files added since the scan can be read too.
- **`plan_change`** quotes changed files at HEAD, moves each function to its current lines, and marks functions that no longer exist.
- **`why`** blames the line at HEAD when the file changed.
- **`check_change`** rebuilds the diff on the HEAD version, so diffs from branches ahead of the scan apply.
- **`blast_radius`** marks callers in changed files ("re-check these lines") instead of quoting stale lines.

Without `head`, Synapse compares with the default branch head. If the branch moved on, the answer says so and **a rescan is queued**.

## Scans catch up

Pushes that land while a scan is running used to fold into that scan, and nothing scanned the newer commit until the next push. Now, after each successful scan, the runner checks the branch head. If it moved during the scan, it scans again.

## Shared code

`ExploreService.textAt(installation, owner, repo, ref, path)` reads a file at any commit, with an in-memory cache keyed by commit. Code receipts and MCP fresh reads both use it. `GithubApiService.compareCommits` is new.

## Tests

- **Unit:** age wording and note formatting for each freshness state, plus scan catch-up (branch moved, didn't move, GitHub down).
- **e2e:**
  - The answer stamp.
  - `head` two commits ahead: outline, function, and `plan_change` quoting current lines and flagging removed functions.
  - An unpushed HEAD.
  - An invalid `head`.
  - The default branch moved: the answer says so and a scan is queued.
