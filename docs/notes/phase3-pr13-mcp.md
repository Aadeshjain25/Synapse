# Phase 3 · PR 13 · MCP server for Claude Code and Cursor

AI coding agents can now ask Synapse for context **before** they write code.
Synapse is a remote MCP server (Model Context Protocol). MCP is an open
standard, so nothing needs approval from Anthropic or Cursor: each user adds
the server with a personal token.

## Tools

| Tool                | What the agent gets                                                                                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan_change`       | For a task in plain words: the files and line ranges most likely to change (ranked), the matching functions, decisions not to break, existing functions to reuse, dependents, tests to run, and the work split into small steps (data → logic → API → UI) |
| `why`               | Reasons behind a file or line: decisions from PRs, reviews and reverts with the PR link; the function at that line; who knows the code. Falls back to the PRs' own words                                                                                  |
| `blast_radius`      | Every caller (file and line) of a file or one function, the importers, and the tests                                                                                                                                                                      |
| `find_existing`     | Search existing functions, classes and methods by what they do, so the agent reuses code instead of duplicating it                                                                                                                                        |
| `list_repositories` | The workspace's repositories and when each was last scanned                                                                                                                                                                                               |

**Facts, not guesses.** Answers come from the deterministic code graph (latest
successful scan) and synced history. No AI runs on our side: the agent's own
model does the reasoning, so this costs Synapse nothing per call.

**Ranking (`plan_change`):**

- The task is split into keywords: camelCase/paths split, filler words
  dropped, light stemming.
- A few synonyms are added (endpoint → controller/route, rate/limit →
  throttle, table → schema/model…). Synonyms count less than the task's own
  words.
- Each file is scored on its file name, folders, symbol names and linked
  decisions. Files that cover more of the task's words rank higher.
- Weak matches are kept only when they import a strong match (for example the
  controller of a matched service).
- Paths the agent passes in `paths` always win.

## Setup (what users do)

**Settings → AI agents:** create a token. It's shown once, with the
copy-paste setup already filled in.

**Claude Code** (run in the project folder):

```
claude mcp add --transport http synapse https://asksynapse.in/api/v1/mcp --header "Authorization: Bearer syn_…"
```

**Cursor** (`.cursor/mcp.json` or `~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "synapse": {
      "url": "https://asksynapse.in/api/v1/mcp",
      "headers": { "Authorization": "Bearer syn_…" }
    }
  }
}
```

The URL goes through the web app's `/api/v1/*` rewrite, so no extra domain is
needed.

## Security

- **Tokens:** `syn_` plus 30 random bytes. Only the SHA-256 hash is stored,
  and the prefix is shown so users can tell tokens apart. Each user can have
  up to 20 active tokens per workspace. They can revoke a token any time, and
  it stops working on the next call.
- **Scope:** one token = one user in one workspace. A token stops working if
  the user leaves the workspace. Read-only: no tool writes anything.
- **Protocol:** an invalid or missing token gets **401** with a
  `WWW-Authenticate: Bearer` header. Rate limit: 120 requests a minute.
- **SHA-256 helper:** session, invitation and API tokens now share one helper,
  `common/hash.ts`. `find_existing` had found the duplicate.

## Protocol details

- Streamable HTTP, stateless.
- `POST /api/v1/mcp` takes a JSON-RPC object or batch and answers with JSON.
  Notifications get 202. `GET` and other methods get 405.
- Methods: `initialize` (protocol 2025-06-18 / 2025-03-26 / 2024-11-05),
  `ping`, `tools/list`, `tools/call`, empty `resources/list` and
  `prompts/list`.
- `initialize` returns `instructions` that tell the agent when to call each
  tool.
- Tool errors such as a wrong path or repository come back as
  `isError: true` with a helpful message.

## Verified

- e2e tests over a real scanned mini repo: tokens (create once, list without
  the secret, cross-workspace 404, revoke), 401, initialize, notifications,
  tools/list, batches, unknown method, 405, every tool, helpful errors,
  workspace isolation.
- Unit tests: tokenizer, ranking, reuse, guardrails, tests, step order,
  hinted paths, symbol search.
- **Official MCP TypeScript SDK client:** connect, list tools and call tools,
  directly and through the Next.js proxy.
- **Claude Code CLI:** `claude mcp add …` then `claude mcp list` reports
  `synapse … ✓ Connected`.

## Data

- `api_tokens` table, from migration `20261019090000_pr_bot_mcp` (PR 12).
