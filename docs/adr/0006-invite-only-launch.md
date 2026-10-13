# 0006 · Invite-only soft launch with a waitlist

**Status:** Accepted (Phase 1, Part 7c)

## Context

The landing page goes public before Ask Synapse ships. We want design partners and a waitlist,
but not strangers creating empty accounts against an unfinished product.

## Decision

- `SIGNUPS_OPEN=false` in production. New accounts (password or GitHub) are allowed only for an email
  that is in `SIGNUP_ALLOWLIST` (exact address or `@domain`) or has a pending, unexpired invitation.
  Everyone else gets `403 invite_only`, which the web turns into "join the waitlist".
- Existing users can always sign in.
- `POST /api/v1/waitlist` is public, rate-limited (5/min/IP), idempotent per email, and always answers
  `{ ok: true }` so it can't be used to check who signed up.
- The Ask screen in the app shows a clearly labelled preview until the feature exists.

## Consequences

- Access is controlled by sending invitations; no admin panel needed yet.
- Flip `SIGNUPS_OPEN=true` for the public launch; nothing else changes.
