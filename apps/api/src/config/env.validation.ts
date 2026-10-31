import * as Joi from 'joi';

/**
 * Validated at boot. The API refuses to start (with a list of every problem)
 * when a required variable is missing or malformed.
 *
 * Only PostgreSQL is required: background jobs run on it too (pg-boss).
 */
export const validationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),

  PORT: Joi.number().port().default(4000),

  WEB_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .default('http://localhost:3000'),

  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .required(),

  // Auth (Part 3). Generate: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
  JWT_ACCESS_SECRET: Joi.string()
    .min(32)
    .invalid('replace-with-64-random-characters-from-the-command-above')
    .required(),
  ACCESS_TOKEN_TTL_SECONDS: Joi.number()
    .integer()
    .min(60)
    .max(3600)
    .default(900),
  REFRESH_TOKEN_TTL_DAYS: Joi.number().integer().min(1).max(90).default(30),

  // Access control (Part 7c). Invite-only launch: SIGNUPS_OPEN=false.
  SIGNUPS_OPEN: Joi.string().valid('true', 'false').default('true'),
  SIGNUP_ALLOWLIST: Joi.string().allow('').optional(),

  // Hosting (Part 7d). Proxy hops in front of the API (Render/Vercel = 1).
  TRUST_PROXY: Joi.number().integer().min(0).max(5).default(0),

  // GitHub App (Part 5). All optional: without them GitHub routes return 503.
  API_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .optional(),
  // Payments (Razorpay). Both empty = billing off (upgrades by email).
  RAZORPAY_KEY_ID: Joi.string()
    .pattern(/^\s*['"]?rzp_(test|live)_\w+['"]?\s*$/)
    .allow('')
    .optional(),
  RAZORPAY_KEY_SECRET: Joi.string().allow('').optional(),
  RAZORPAY_WEBHOOK_SECRET: Joi.string().allow('').optional(),

  // Emails (Resend), admin and error tracking. All optional.
  RESEND_API_KEY: Joi.string().allow('').optional(),
  EMAIL_FROM: Joi.string().allow('').optional(),
  SUPPORT_EMAIL: Joi.string().allow('').optional(),
  ADMIN_EMAILS: Joi.string().allow('').optional(),
  SENTRY_DSN: Joi.string().allow('').optional(),

  GITHUB_APP_ID: Joi.string().pattern(/^\d+$/).allow('').optional(),
  GITHUB_APP_SLUG: Joi.string()
    .pattern(/^[a-z0-9-]+$/, 'slug (lower-case, no "github.com/apps/")')
    .allow('')
    .optional(),
  GITHUB_CLIENT_ID: Joi.string().allow('').optional(),
  GITHUB_CLIENT_SECRET: Joi.string().allow('').optional(),
  GITHUB_PRIVATE_KEY: Joi.string().allow('').optional(),
  GITHUB_PRIVATE_KEY_PATH: Joi.string().allow('').optional(),
  GITHUB_WEBHOOK_SECRET: Joi.string().min(20).allow('').optional(),
  GITHUB_WEBHOOK_PROXY_URL: Joi.string().uri().allow('').optional(),
  GITHUB_PUBLIC_TOKEN: Joi.string().allow('').optional(),
  GEMINI_API_KEY: Joi.string().allow('').optional(),
  GEMINI_PAID_API_KEY: Joi.string().allow('').optional(),
  AI_PAID_CHECKS_PER_MINUTE: Joi.number().integer().min(1).optional(),
  GEMINI_MODEL: Joi.string().allow('').optional(),
  GEMINI_FALLBACK_MODEL: Joi.string().allow('').optional(),
  AI_CHECKS_PER_MINUTE: Joi.number().integer().min(1).optional(),
  AI_CHECKS_PER_DAY: Joi.number().integer().min(0).optional(),
  SEED_DEMO_PASSWORD: Joi.string().allow('').optional(),

  // Background jobs (Phase 2). Default: on, except NODE_ENV=test.
  JOBS_ENABLED: Joi.string().valid('true', 'false').optional(),
  JOBS_POLL_SECONDS: Joi.number().integer().min(1).max(3600).default(1800),
  JOBS_MAINTENANCE_SECONDS: Joi.number()
    .integer()
    .min(60)
    .max(23 * 60 * 60)
    .default(6 * 60 * 60),
  JOBS_MAX_CONNECTIONS: Joi.number().integer().min(1).max(10).default(3),

  REDIS_URL: Joi.string()
    .uri({ scheme: ['redis', 'rediss'] })
    .optional(),
  NEO4J_URI: Joi.string().optional(),
  NEO4J_USERNAME: Joi.string().optional(),
  NEO4J_PASSWORD: Joi.string().optional(),
});

export const validationOptions: Joi.ValidationOptions = {
  abortEarly: false,
  allowUnknown: true,
};
