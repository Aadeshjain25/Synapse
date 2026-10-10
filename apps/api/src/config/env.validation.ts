import * as Joi from 'joi';

/**
 * Validated at boot. The API refuses to start (with a list of every problem)
 * when a required variable is missing or malformed.
 *
 * Phase 1 only needs PostgreSQL. Redis and Neo4j become required in later phases.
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

  JWT_SECRET: Joi.string().min(16).optional(),

  GITHUB_CLIENT_ID: Joi.string().allow('').optional(),
  GITHUB_CLIENT_SECRET: Joi.string().allow('').optional(),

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
