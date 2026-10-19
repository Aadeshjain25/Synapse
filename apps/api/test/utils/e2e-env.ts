/**
 * Runs before every e2e file. The suites create brand-new accounts, so they
 * need open signups even if your local .env runs invite-only (SIGNUPS_OPEN=false).
 * Real environment variables win over .env, so this overrides it for tests only.
 */
process.env.SIGNUPS_OPEN = 'true';
// Fake Razorpay test keys so billing routes are on; no request leaves the test (the API call is mocked).
process.env.RAZORPAY_KEY_ID = 'rzp_test_e2e';
process.env.RAZORPAY_KEY_SECRET = 'e2e_secret';
process.env.RAZORPAY_WEBHOOK_SECRET = 'e2e_webhook_secret';
// The /admin numbers page is limited to these emails.
process.env.ADMIN_EMAILS = 'admin-e2e@synapse.test';
