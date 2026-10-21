// Browser error tracking. Off unless NEXT_PUBLIC_SENTRY_DSN is set.
import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    // Errors only: no performance tracing, no session replay, no PII.
    tracesSampleRate: 0,
    sendDefaultPii: false,
    // Browser extensions inject scripts into every page; their crashes are not ours.
    denyUrls: [
      /^chrome-extension:\/\//,
      /^moz-extension:\/\//,
      /^safari(-web)?-extension:\/\//,
    ],
    ignoreErrors: [/reading 'M_ID'/],
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
