# Phase 3 · PR 21 · First-run "wow"

Unblocked's users "didn't evaluate alternatives — once we saw what it could do with our internal knowledge… we were sold." The first experience on the team's own repo decides the sale, so this PR makes it arrive in minutes.

## PR bot reviews your newest open PR on its own

After a repository's history is mined for the **first** time (right after the first scan), the PR bot reviews the newest open pull request if the bot is on. The team sees a real Synapse comment on real work without opening a new PR. Later syncs don't do this again. The bot edits its own comment, so it never posts twice.

## "Get started" checklist (Repositories page)

A live, dismissible card with five steps:

1. **Connect a repository**
2. **First scan**
3. **The why is mined**
4. **PR bot reviewed `<repo> #N`**, linking straight to the comment
5. **Connect Claude or Cursor**: done once you've used a token or connected an app, with a link to Settings → AI agents

It polls every 10 s while a scan or the first history sync is running, hides when all five are done, and stays hidden once dismissed (remembered per workspace in this browser).

API: `GET /workspaces/:id/onboarding` returns repositories, scanned, history synced, the latest PR bot comment and whether you've connected an agent.

## Tests

- **e2e:**
  - The first sync queues `pr-review` for the newest open PR, and later syncs don't.
  - The onboarding counts, including that a used agent token marks the agent step done.
- **Unit:** step logic, including the link to the PR comment.
