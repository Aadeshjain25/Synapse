import { INestApplication, ValidationPipe } from '@nestjs/common';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

/**
 * Everything that configures the HTTP layer, shared by main.ts and the e2e
 * tests so tests exercise exactly what production runs.
 */
export function configureApp(app: INestApplication, webUrl: string): void {
  app.enableShutdownHooks();
  app.use(helmet());
  app.use(compression());
  app.use(cookieParser());

  app.enableCors({ origin: webUrl, credentials: true });
  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
}
