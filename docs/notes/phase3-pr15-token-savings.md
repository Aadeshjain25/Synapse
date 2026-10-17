# Phase 3 · PR 15 · Fewer tokens for AI agents

Agents waste most tokens **reading whole files to find a few lines**. Synapse
knows where every function starts and ends, so it can hand over only the
lines that matter.

## New tools

| Tool        | What the agent gets                                                                                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_code` | With `symbol`: just that function, method or class, with line numbers. Without: the file's **outline** (every declaration, its signature, line range and usage count).                             |
| `tests_for` | The tests covering the changed files: same-name tests and direct importers, then tests one import away, grouped by package with a ready command. Runs fewer tests, so there's less output to read. |

## Better existing tools

- **`plan_change`**
  - Quotes the **signature and key lines** (the lines that mention the task) of the top functions in the top 4 files, so planning often needs no file reads.
  - For tasks that mention an endpoint, route, page or webhook, the **entry point** (controller, route or page) is listed first and marked.
- **`blast_radius`** shows each **calling line of code**, so the agent doesn't open every caller.
- **`why`**
  - **Commit fallback:** with a line, it shows the commit that last changed it (git blame via GitHub GraphQL), including the message body. Without a line and with no recorded decision, it shows the latest commits to the file (merge commits skipped). Teams that push straight to main now get real answers.
  - With a line, decisions are split into ones that **cover the line** and ones **elsewhere in the file**, so an unrelated PR isn't presented as the reason.
- **Instructions** (sent once in `initialize`) now tell agents to use `read_code` instead of opening whole files, `blast_radius` instead of opening callers, and `tests_for` instead of the whole suite.

Code and commits are read live from GitHub with the installation token, at the scanned commit, and cached in memory. Synapse still stores no source code. If GitHub can't serve a file, tools still answer without the quoted lines.

## Measuring it: `scripts/bench-agent.mjs`

```
node scripts/bench-agent.mjs --runs 3
```

- **How it runs:** each task goes through headless Claude Code (`claude -p --output-format stream-json`), once with Synapse allowed and once with it blocked. The order alternates so neither mode always gets a warm cache. Editing tools are blocked, so no code is changed.
- **What it reports:** median tokens, cost, time, file reads and Synapse calls per task, plus a CSV of every run.
- **Tasks:** pass your own with `--tasks file.txt`, one per line.

**Claim a saving publicly only after measuring it** on a real-size repository.

## Tests

- **Unit:** signature extraction (decorators, comments, wrapped parameters), numbered and dedented snippets, outline nesting, key lines, `testsFor` (same-name, `__tests__`, direct, indirect, unknown), and entry-point ordering.
- **e2e:**
  - `read_code`: outline, one function, and a missing name.
  - `tests_for`.
  - `plan_change`: entry point first, plus signature and key lines.
  - `blast_radius`: the calling line.
  - `why`: blame commit (trailers stripped) and file commits (merge commits skipped).
  - GitHub is stubbed in all of these.
