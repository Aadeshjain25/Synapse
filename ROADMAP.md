# Roadmap

What's next for Synapse, roughly in order. Shipped work is in [CHANGELOG.md](CHANGELOG.md).

## Now

- Ask explains flows, tests, unused code and recent changes on public repo pages
- Product Hunt launch

## Next

- Ask Synapse in the dashboard for private repos
- Shareable answer links with preview images
- README badge for scanned repos
- Accuracy round 2 on repos the engine has never seen

## Later

- Go support
- Savings meter: what Synapse saved each team in tokens and cost
- Automatic check before an agent says "done"

## Ideas being weighed

- Public repos over MCP: ask Claude, Claude Code or Cursor about any public GitHub repo with one URL, no signup
- PR bot warns when a changed function has callers the PR didn't update, with a copy-paste fix prompt
- Flag high-traffic functions that have no linked tests, in briefs and on PRs
 docs/roadmap-db-sleep
- Let the database sleep when idle: slower job-queue polling and a health check that skips the database
- 14 days of Pro free for anyone who signs up through a creator link
- Accuracy test set: real questions with known right files, scored for top-1 and top-3 in CI
- `explain_error`: paste a stack trace, get the likely cause, the PR, callers at risk and tests
- CI insights: flaky and slow tests from GitHub Actions, linked to the code they cover
- Deploy watch: which PRs went out in a deploy and what they put at risk
- Pulse: production calls, latency and errors per function, from OpenTelemetry traces
- `synapse.yml` for internal frameworks: custom entry points and call patterns
- Cross-repo service map for microservices: which services call which routes
