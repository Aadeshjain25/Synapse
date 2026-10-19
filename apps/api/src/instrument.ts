// Loaded first by main.ts, before Nest starts, so Sentry can hook in.
import * as Sentry from '@sentry/nestjs';

const dsn = process.env.SENTRY_DSN?.trim();
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? 'development',
    // Errors only: no performance tracing, no request bodies or cookies.
    tracesSampleRate: 0,
    sendDefaultPii: false,
  });
}
