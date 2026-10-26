# Security policy

## Reporting a vulnerability

Please report security issues privately by email to **aadeshjain2004@gmail.com**, not in a public issue or pull request.

Include what you found, how to reproduce it, and what it affects. You'll get a reply within 3 working days, and a fix or a plan within 14 days for confirmed issues.

The machine-readable contact is at [`/.well-known/security.txt`](https://asksynapse.in/.well-known/security.txt).

## Scope

- asksynapse.in (web app and API)
- The Synapse MCP server and its OAuth sign-in
- The Synapse GitHub App and PR bot

## How we handle your code

- The GitHub App has read-only access to code; it writes only the optional PR comment.
- Customer code is never used to train models.
- Secrets live in the hosting providers' environment settings, never in the repository.
