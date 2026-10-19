// Must be the first import: error tracking hooks into everything after it.
import './instrument';

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import type { AppConfig } from './config/app.config';

async function bootstrap(): Promise<void> {
  // rawBody: GitHub webhook signatures are computed over the exact bytes received.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  const { port, webUrl, trustProxy } = app
    .get(ConfigService)
    .getOrThrow<AppConfig>('app');

  // Behind Render / the Vercel proxy the client IP is in X-Forwarded-For.
  // Without this every request shares the proxy's IP — and its rate limit.
  if (trustProxy > 0) app.set('trust proxy', trustProxy);

  configureApp(app, webUrl);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Synapse API')
    .setDescription('Engineering intelligence platform')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(
    'docs',
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
    { swaggerOptions: { persistAuthorization: true, withCredentials: true } },
  );

  await app.listen(port);

  const logger = new Logger('Bootstrap');
  logger.log(`API running on http://localhost:${port}/api/v1`);
  logger.log(`Swagger docs on http://localhost:${port}/docs`);
}

bootstrap().catch((error: unknown) => {
  new Logger('Bootstrap').error(error);
  process.exit(1);
});
