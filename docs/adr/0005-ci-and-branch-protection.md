# 0005 · Every change goes through CI on a pull request

**Status:** Accepted (Phase 1, Part 6)

## Decision

- `main` is protected. Work happens on one branch per part and merges through a PR.
- CI (`.github/workflows/ci.yml`) runs lint, strict type-check, unit tests and build, then end-to-end
  tests against a throwaway PostgreSQL 16 with migrations applied.
- No secrets in the workflow: Postgres uses trust auth inside the job, and the JWT secret is generated
  per run.
- Dependabot opens weekly PRs; npm major-version bumps are ignored and handled deliberately.

## Consequences

- A broken migration or failing test can't reach `main` (or production, which deploys from `main`).
- E2E tests must clean up after themselves and must not depend on local `.env` choices
  (`apps/api/test/utils/e2e-env.ts` forces open signups for tests).
