# Architecture decision records

Short notes on decisions that shape the codebase: the context, what we chose, and what it costs us.
New ADRs get the next number; superseded ones stay, marked as such.

| #                                                            | Decision                                              | Status   |
| ------------------------------------------------------------ | ----------------------------------------------------- | -------- |
| [0001](0001-cookie-sessions-with-rotating-refresh-tokens.md) | httpOnly cookie sessions with rotating refresh tokens | Accepted |
| [0002](0002-workspace-tenancy-and-404s.md)                   | Workspace tenancy; outsiders get 404                  | Accepted |
| [0003](0003-github-app-not-oauth-app.md)                     | A read-only GitHub App, not an OAuth app              | Accepted |
| [0004](0004-same-origin-api-proxy.md)                        | The browser only talks to the web origin              | Accepted |
| [0005](0005-ci-and-branch-protection.md)                     | Every change goes through CI on a pull request        | Accepted |
| [0006](0006-invite-only-launch.md)                           | Invite-only soft launch with a waitlist               | Accepted |
| [0007](0007-code-graph-and-team-memory-in-postgres.md)       | Code graph and team memory live in Postgres           | Accepted |
| [0008](0008-background-jobs-on-pg-boss.md)                   | Background jobs run on pg-boss (Postgres)             | Accepted |
