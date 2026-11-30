// Sentry must be initialized before any other module is imported (it auto-instruments
// Node internals). This file loads .env first, then inits Sentry — and is a no-op if
// SENTRY_DSN is unset (e.g. in tests, which never import this module).
import "./loadEnv";
import * as Sentry from "@sentry/node";

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "development",
    // Error tracking only for now; performance tracing off.
    tracesSampleRate: 0,
  });
}
