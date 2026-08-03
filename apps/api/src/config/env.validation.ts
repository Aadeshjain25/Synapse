import * as Joi from 'joi';

export const validationSchema = Joi.object({
  PORT: Joi.number().required(),

  DATABASE_URL: Joi.string().required(),

  REDIS_URL: Joi.string().required(),

  NEO4J_URI: Joi.string().required(),

  NEO4J_USERNAME: Joi.string().required(),

  NEO4J_PASSWORD: Joi.string().required(),
});