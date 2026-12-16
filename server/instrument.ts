/**
 * Sentry initialisation. Sentry 8+ instruments Express, HTTP and the database drivers through
 * OpenTelemetry, and only if init runs BEFORE those modules are loaded. The build keeps npm
 * packages external, so the bundled server's `import express` runs before any code in the bundle
 * can call init. This file is therefore built as its own entry (dist/instrument.js) and preloaded:
 *   node --import ./dist/instrument.js dist/index.js
 *   tsx --import ./server/instrument.ts server/index.ts
 * server/index.ts also imports it, so Sentry still initialises (without automatic tracing) if the
 * flag is ever missing. The guard keeps the second load from calling init again (newer Sentry
 * releases warn about that).
 */
import * as Sentry from "@sentry/node";

const sentryDsn = process.env.SENTRY_DSN;
const isEnabled = process.env.NODE_ENV !== "test" && Boolean(sentryDsn);

if (!Sentry.getClient()) {
  Sentry.init({
    dsn: sentryDsn,
    enabled: isEnabled,
    environment: process.env.NODE_ENV ?? "development",
    tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1.0,
  });
}
