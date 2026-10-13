/**
 * Runs before every e2e file. The suites create brand-new accounts, so they
 * need open signups even if your local .env runs invite-only (SIGNUPS_OPEN=false).
 * Real environment variables win over .env, so this overrides it for tests only.
 */
process.env.SIGNUPS_OPEN = 'true';
