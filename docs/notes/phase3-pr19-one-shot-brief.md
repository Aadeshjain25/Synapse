# Phase 3 · PR 19 · One-shot brief, Claude Code hook, real benchmark

The first benchmark (plan-only tasks) showed Synapse costing more. The agent made 4–8 Synapse calls and still opened files, and each call was another round trip that resent the whole conversation. Unblocked's "48% fewer tokens" comes from a different source: on a long edit task, fewer **wrong attempts** (75% fewer correction cycles). This PR goes after that.

## plan_change is a complete brief

- **Key functions in full.** The top 2 functions in the top 4 files are quoted whole (up to 30 lines each, 90 in total). Longer ones get their signature and key lines.
- **Callers** of each quoted function, as file:line ("update them if the signature changes"). This prevents the most expensive mistake: breaking callers and then finding out from the compiler.
- **Existing pattern to follow:** the best used example of how the codebase already does this, when it's not already in the brief.
- **Tests to run (only these):** same-name tests and importers, plus e2e tests matched by name.
- **Ends with a rule:** "This brief is complete for starting the task: don't search for or re-read code it quotes until you edit that file."

## Firm instructions (initialize)

Call `plan_change` **once** with `head`. Trust the brief and don't re-read what it quotes. Use other tools only for what it doesn't cover. Before finishing, call `check_change` with the diff and run only the tests it lists.

## Claude Code hook: `asksynapse.in/synapse-hook.mjs`

- **What it does:** a `UserPromptSubmit` hook. Before Claude sees a prompt that looks like a coding task, it calls `plan_change` with the prompt, `git rev-parse HEAD`, and the repository from `git remote`. It adds the brief as context, so Claude starts with it and makes **zero** extra tool calls.
- **Failure behaviour:** it never blocks. Chat prompts, slash commands, errors and timeouts (20 s) add nothing.
- **Setup:** Settings → AI agents → **Auto brief (hook)** gives a download command, the `SYNAPSE_TOKEN` line, and the `.claude/settings.json` snippet. There is also a new **Claude app** tab, for a custom connector with a request header (Claude.ai, Desktop, Cowork).

## Benchmark v2: `scripts/bench-agent.mjs`

- **Modes:** `without` (Synapse blocked), `tool` (the agent decides), `brief` (the brief comes with the task, through the same code as the hook).
- **Edit tasks** really change code:
  - The agent type-checks and tests.
  - Failed checks are counted as **correction cycles** by parsing Bash test/tsc/lint results from the stream.
  - `--verify CMD` checks the result after each run.
  - The working tree is reset after each run, and the script requires a clean tree to start.
- **Reports:** median tokens, cost, time, reads, failed checks, Synapse calls and verify pass rate, compared with `without`, plus a CSV saved to the temp folder.
- **Stops early** when the Claude usage limit is hit, instead of recording zeros.

Example:

```
node scripts/bench-agent.mjs --kind edit --runs 3 --verify "pnpm --filter api exec tsc --noEmit"
```

We publish a number only if it holds up over 3+ runs.
