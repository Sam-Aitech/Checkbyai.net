import "./instrument";
import express from "express";
import { ensureCosReviewSchema } from "./utils/cosReviewSchema";
import { ensureAdminAlertSchema } from "./utils/adminAlertSchema";
import compression from "compression";
import rateLimit from "express-rate-limit";
import * as Sentry from "@sentry/node";
import { makeRateLimitStore } from "./utils/redisRateLimitStore";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import nodePath from "node:path";
import { collectInlineStyleHashes, createSecurityHeadersMiddleware, resolveConnectSrcExtra } from "./securityHeaders";
import { storage } from "./storage";
import { pool } from "./db";
import { logger } from "./utils/logger";
import { getOwnerEmails } from "./middleware/effectiveRole";
import { getTrustProxyHops } from "./utils/trustProxy";
import { trackRequestQueries } from "./utils/queryStats";
import { errorHandler } from "./lib/errorHandler";
import { assertOutboundConfig } from "./security/outboundPolicy";
import { createWwwRedirect } from "./middleware/wwwRedirect";
import { createTrailingSlashRedirect } from "./middleware/trailingSlashRedirect";

// Import the job queue setup
import { initJobQueue, setupWorkers, shutdownWorkers } from "./services/jobQueue";
import { initRedisCache, cacheFlushPattern, getRedis } from "./utils/redisClient";
import { getIO } from "./services/socketGateway";
import { ensureIndexReady } from "./utils/sponsorSearch";
import { runSponsorMonitorJob } from "./utils/sponsorMonitorJob";

// Startup validation — fail fast if truly critical env vars are missing
// ADMIN_EMAIL is intentionally excluded: the app handles its absence gracefully (admin emails disabled)
const REQUIRED_ENV_VARS = [
  "DATABASE_URL",
  "SESSION_SECRET",
  "PHONE_ENCRYPTION_KEY",
  "IP_HASH_SALT",
  "CHECKOUT_HMAC_SECRET",
  "DIGEST_SIGNING_KEY",
  "STRIPE_WEBHOOK_SECRET",
];

const missingVars = REQUIRED_ENV_VARS.filter((v) => !process.env[v]);
if (missingVars.length > 0) {
  missingVars.forEach((v) => logger.fatal({ envVar: v }, `CRITICAL: Missing required environment variable: ${v}`));
  if (process.env.NODE_ENV === "production") {
    process.exit(1);
  }
}

// Customer purchase receipts and admin review alerts go out by email. Not fatal (the app still
// works), but a silent miss here is how a paying customer ends up with no confirmation.
for (const v of ["RESEND_API_KEY", "ADMIN_EMAIL"]) {
  if (!process.env[v]) {
    logger.warn({ envVar: v }, `Email is degraded: ${v} is not set (purchase receipts and/or admin review alerts will not be sent)`);
  }
}

// Entropy guard: existence is checked above, but a trivially guessable
// SESSION_SECRET signs every session cookie. Reject weak values in production.
// (SEC-011 follow-up: length/entropy was previously not validated at all.)
const sessionSecret = process.env.SESSION_SECRET;
if (sessionSecret && process.env.NODE_ENV === "production") {
  const looksWeak =
    sessionSecret.length < 32 ||
    /^(changeme|secret|password|test|dev|insecure)/i.test(sessionSecret);
  if (looksWeak) {
    logger.fatal(
      "CRITICAL: SESSION_SECRET is too short or trivial. Generate with: openssl rand -hex 64"
    );
    process.exit(1);
  }
}

// The local-development outbound exception must never be active outside development.
try {
  assertOutboundConfig();
} catch (err) {
  logger.fatal({ err }, "CRITICAL: invalid outbound policy configuration");
  process.exit(1);
}

// ── Python ETL Agent Health Check (Phase 1d) ──
async function checkPythonBackend() {
  const pythonUrl = process.env.PYTHON_BACKEND_URL || "http://localhost:8000";
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${pythonUrl}/health`, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) {
      logger.info({ url: pythonUrl }, "Python ETL agent is ONLINE");
    } else {
      logger.warn({ url: pythonUrl, status: res.status }, "Python ETL agent returned non-OK status");
    }
  } catch (err) {
    logger.error(
      { url: pythonUrl, error: err instanceof Error ? err.message : String(err) },
      "Python ETL agent is OFFLINE. CSV discovery fallback to Scrapling will be unavailable."
    );
  }
}

const isProduction = process.env.NODE_ENV === "production";
async function seedAdminUser() {
  try {
    const adminEmail = process.env.ADMIN_EMAIL;
    
    if (!adminEmail) {
      log("ADMIN_EMAIL environment variable is required for admin setup");
      return;
    }
    
    const existingEmailAdmin = await storage.getUserByEmail(adminEmail);
    
    if (!existingEmailAdmin) {
      await storage.upsertUser({
        id: "admin_primary",
        username: adminEmail,
        email: adminEmail,
        authProvider: "admin",
        role: "admin",
        isVerified: true,
        cosCheckApproved: true,
      });
      log(`Admin user created: ${adminEmail} (OTP login only)`);
    } else {
      await storage.upsertUser({
        ...existingEmailAdmin,
        role: "admin",
        isVerified: true,
        cosCheckApproved: true,
      });
      log(`Admin user updated: ${adminEmail}`);
    }
  } catch (error) {
    logger.error({ err: error }, "Failed to seed admin user");
  }
}

const app = express();
// Express 5 defaults to the "simple" query parser; keep nested/array (qs) parsing as in Express 4.
app.set("query parser", "extended");

// Trust the first proxy so req.ip is the real client IP behind Nginx/load balancer.
// Without this, req.ip is undefined or 127.0.0.1, which breaks all IP-based rate limiting.
app.set("trust proxy", getTrustProxyHops());
app.disable('x-powered-by');

// Helmet is applied first to enforce baseline browser hardening before any other middleware.
// Production CSP allow-lists the inline <style> blocks of the built HTML by hash (no 'unsafe-inline').
app.use(createSecurityHeadersMiddleware(isProduction, {
  styleHashes: isProduction ? collectInlineStyleHashes(nodePath.resolve(import.meta.dirname, "..", "dist", "public")) : [],
  connectSrcExtra: resolveConnectSrcExtra(),
}));

app.use(compression({
  level: 6,
  threshold: 1024,
  filter: (req, res) => {
    if (req.url.startsWith('/api/auth')) return false;
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  },
}));


// Global catch-all fallback rate limiter (200 req / 15 min per IP).
// Covers all endpoints that don't have their own tighter limiter.
// This resolves the bulk of the 100+ CodeQL "Missing rate limiting" alerts.
const globalFallbackLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    standardHeaders: true,
    legacyHeaders: false,
    store: makeRateLimitStore("rl:global:"),
    message: { message: "Too many requests. Please try again later." },
});
// Scope to /api only — applying globally would rate-limit Vite dev-mode
// module requests (/src/, /@vite/, /@fs/, etc.) and break lazy-loaded routes.
app.use('/api', globalFallbackLimiter);
// WWW redirect middleware - redirect www to non-www
app.use(createWwwRedirect());
// One trailing-slash rule (none, root excepted) so /pricing/ is not a second indexable URL
app.use(createTrailingSlashRedirect());

// T001: Security and Performance Headers
app.use((req, res, next) => {
  res.header(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")'
  );


  // Performance headers for static assets
  if (req.url.match(/\.(jpg|jpeg|png|gif|ico|css|js|svg|woff|woff2|ttf|eot)$/)) {
    res.header('Cache-Control', 'public, max-age=31536000, immutable'); // 1 year
    res.header('Expires', new Date(Date.now() + 31536000000).toUTCString());
  }
  
  // Block access to uploads folder (private documents)
  if (req.url.startsWith('/uploads/')) {
    return res.status(403).send('Access denied');
  }
  
  // Block directory listing attempts
  if (req.url.endsWith('/') && req.url !== '/') {
    return res.status(404).send('Directory listing disabled');
  }
  
  next();
});

// Add CORS middleware — explicit origin whitelist (never reflect Host header)
app.use((req, res, next) => {
  const ALLOWED_ORIGINS = [
    'https://checkbyai.net',
    'https://www.checkbyai.net',
    ...(process.env.NODE_ENV !== 'production'
      ? ['http://localhost:5000', 'http://localhost:3000', 'http://127.0.0.1:5000']
      : []),
    ...(process.env.APP_URL ? [process.env.APP_URL] : []),
  ];

  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Credentials', 'true');
  }

  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');

  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
  } else {
    next();
  }
});

// Body parsing middleware (excluding multipart which multer handles)
//
// Stripe webhooks need the exact raw bytes for signature verification and can
// exceed the global JSON cap — give them a dedicated raw parser mounted BEFORE
// the global express.json (body-parser marks the body parsed, so express.json
// skips these requests).
app.use('/api/stripe-webhook', express.raw({ type: 'application/json', limit: '1mb' }));
app.use((req, res, next) => {
  if (req.originalUrl.startsWith('/api/stripe-webhook') && Buffer.isBuffer(req.body)) {
    (req as any).rawBody = req.body;
  }
  next();
});

// Global JSON cap: 256kb. No mounted endpoint legitimately exceeds this —
// file uploads go through multer (multipart), Stripe through the raw parser
// above. The previous 10mb limit let any anonymous POST pin up to 10MB of
// heap per request (memory-DoS amplifier) and JSON.parse up to 10MB on the
// single event loop per request (~50-200ms stall).
// The verify callback stays as a belt-and-braces rawBody source for the
// webhook if the raw parser above ever skips it (e.g. missing content-type).
app.use(express.json({
  limit: '256kb',
  verify: (req: any, _res, buf) => {
    if (req.originalUrl && req.originalUrl.startsWith('/api/stripe-webhook')) {
      req.rawBody = buf;
    }
  },
}));
// T005: Use extended:false to prevent prototype pollution via nested object parsing
app.use(express.urlencoded({ extended: false, limit: '64kb' }));
// Express 5 leaves req.body undefined when no parser handled the request (Express 4 gave {}).
// Many handlers destructure req.body, so restore the empty-object default.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});

// After the body parsers, before sessions and routes: labels database queries by route.
app.use(trackRequestQueries);

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      // Deliberately does NOT serialize the response body: the previous
      // implementation JSON.stringify'd every /api response (including 50-row
      // directory pages and the search-index payload) only to truncate it to
      // 80 chars — pure CPU/GC cost on the hot path. Status + latency is the
      // signal that matters; response content belongs in structured logs
      // where explicitly emitted.
      const size = res.getHeader('content-length');
      log(`${req.method} ${path} ${res.statusCode} in ${duration}ms${size ? ` (${size}b)` : ""}`);
    }
  });

  next();
});

// Session-level Postgres advisory lock name — serialises boot DDL across
// replicas so only one instance runs the fixbacks below (the rest block
// until the leader finishes, then no-op on the idempotent statements).
const BOOT_DDL_LOCK_KEY = 'checkbyai:boot_ddl';

async function applyDataFixbacks() {
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    // Single-leader boot: with N replicas every instance would otherwise
    // run DDL + CONCURRENTLY index builds concurrently — pointless DB load
    // and a source of 42P07/lock contention. Blocks until the leader's
    // session ends (advisory locks auto-release on disconnect, so a
    // crashed leader can't wedge later boots). statement_timeout bounds
    // the wait; on timeout we proceed anyway — every statement below is
    // idempotent (IF NOT EXISTS / backfill WHERE-clause self-terminates).
    try {
      await client.query("SET statement_timeout = '120s'");
      await client.query(`SELECT pg_advisory_lock(hashtext('${BOOT_DDL_LOCK_KEY}'))`);
      lockAcquired = true;
      await client.query("SET statement_timeout = 0");
      logger.info("[Boot] Acquired boot-DDL advisory lock (single-leader fixbacks)");
    } catch (err) {
      logger.warn({ err }, "[Boot] Timed out waiting for boot-DDL leader — proceeding with idempotent fixbacks anyway");
    }

    // Required additive fields must exist before ORM profile queries.
    await ensureCosReviewSchema(client);
    await ensureAdminAlertSchema(client);

    // ── Table-backed locks initialization ──
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS "job_locks" (
          "job_name" VARCHAR(100) PRIMARY KEY,
          "locked_at" TIMESTAMP WITH TIME ZONE NOT NULL,
          "locked_by" VARCHAR(255) NOT NULL,
          "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL
        )
      `);
    } catch (err) {
      logger.error({ err }, "Failed to ensure job_locks table exists at startup");
    }

    // ── job_alert_preferences guard ──────────────────────────────────────────
    // Migration 0002 defines this table but drizzle-kit migrate is not always
    // run before the dev server starts.  This idempotent DDL ensures the table
    // is always present so the nightly JobAlertJob cron never fails with
    // "relation job_alert_preferences does not exist".
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS "job_alert_preferences" (
          "id"          INTEGER PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY,
          "user_id"     VARCHAR(255) NOT NULL,
          "fingerprint" VARCHAR(500) NOT NULL,
          "enabled"     BOOLEAN NOT NULL DEFAULT TRUE,
          "created_at"  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          "updated_at"  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          UNIQUE("user_id", "fingerprint")
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS "idx_job_prefs_user_id" ON "job_alert_preferences"("user_id")`);
      await client.query(`CREATE INDEX IF NOT EXISTS "idx_job_prefs_fingerprint" ON "job_alert_preferences"("fingerprint") WHERE enabled = TRUE`);
    } catch (err) {
      logger.error({ err }, "Failed to ensure job_alert_preferences table exists at startup");
    }


    // ── One-time backfill: retire the legacy "NOT_LISTED" status value ──────
    // The current schema enum is ACTIVE | NEWLY_GRANTED | GRACE_PERIOD | REMOVED_REVOKED.
    // Earlier ingestion code wrote NOT_LISTED rows that were never migrated,
    // which caused the Sponsor Monitor UI to render a green "Active" badge for
    // companies whose licence had actually been revoked. This backfill is
    // idempotent — once all rows are migrated, the WHERE clause matches none.
    try {
      const notListedFix = await client.query(
        `UPDATE "sponsor_canonical"
         SET    "status"     = 'REMOVED_REVOKED',
                "removed_at" = COALESCE("removed_at", ("last_seen" + INTERVAL '1 day')::timestamptz)
         WHERE  "status" = 'NOT_LISTED'`,
      );
      // rowCount only — RETURNING 1 would materialise every updated row
      // (up to the full ~140k register) just to count them.
      const fixedRows = notListedFix.rowCount ?? 0;
      if (fixedRows > 0) {
        log(`Migrated ${fixedRows} legacy NOT_LISTED rows → REMOVED_REVOKED`);
      }
    } catch (err) {
      logger.warn({ err }, "Non-blocking: NOT_LISTED → REMOVED_REVOKED backfill failed");
    }

    // ── sponsor_changes.is_test guard ─────────────────────────────────────────
    // Migration 0018 adds this column but drizzle-kit migrate may not run before
    // the dev server starts.  The /api/sponsor-changes endpoint filters on it.
    // NOTE: PostgreSQL has no `ADD COLUMN IF NOT EXISTS` (still a syntax
    // error through PG17) — the DO block below is the idempotent form.
    try {
      await client.query(`
        DO $$ BEGIN
          ALTER TABLE "sponsor_changes" ADD COLUMN "is_test" boolean DEFAULT false;
        EXCEPTION WHEN duplicate_column THEN NULL;
        END $$;
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS "idx_sponsor_changes_is_test"
        ON "sponsor_changes" ("is_test")
      `);
    } catch (err) {
      logger.error({ err }, "Failed to ensure sponsor_changes.is_test column exists at startup");
    }

    // ── monitor_job_runs.is_gap_day guard ─────────────────────────────────────
    // Migration 0020 adds this column but drizzle-kit migrate may not run before
    // the dev server starts.  The job telemetry upsert writes this column.
    // Same `ADD COLUMN IF NOT EXISTS` caveat as above — DO block instead.
    try {
      await client.query(`
        DO $$ BEGIN
          ALTER TABLE "monitor_job_runs" ADD COLUMN "is_gap_day" boolean DEFAULT false;
        EXCEPTION WHEN duplicate_column THEN NULL;
        END $$;
      `);
    } catch (err) {
      logger.error({ err }, "Failed to ensure monitor_job_runs.is_gap_day column exists at startup");
    }
    // Concurrent indexes run outside a transaction (CREATE INDEX CONCURRENTLY
    // requirement) — they run on this same dedicated client in autocommit
    // mode (no BEGIN issued), still while the boot-DDL lock is held so only
    // one replica builds them.
    const concurrentIndexes = [
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_sc_status_name" ON "sponsor_canonical"("status", "current_name")`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_sc_status_town" ON "sponsor_canonical"("status", "town_city")`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_sc_status_type" ON "sponsor_canonical"("status", "type_rating")`,
      // Backs the export.csv keyset pagination (current_name, id) row comparison.
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_sc_current_name_id" ON "sponsor_canonical"("current_name", "id")`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_changes_date_type" ON "sponsor_changes"("snapshot_date" DESC, "change_type")`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_changes_fp_detected" ON "sponsor_changes"("fingerprint", "detected_at" DESC) WHERE "fingerprint" IS NOT NULL`,
    ];
    for (const sql of concurrentIndexes) {
      try {
        await client.query(sql);
      } catch (err: any) {
        if (err?.code === '42P07') continue;
        logger.warn({ err }, "Non-blocking: concurrent index creation failed (will retry next boot)");
      }
    }
  } finally {
    if (lockAcquired) {
      try {
        await client.query(`SELECT pg_advisory_unlock(hashtext('${BOOT_DDL_LOCK_KEY}'))`);
      } catch (err) {
        logger.warn({ err }, "[Boot] Failed to release boot-DDL advisory lock (session close will)");
      }
    }
    // Always reset — pooled clients are reused, and a leaked
    // statement_timeout would cap every future borrower's queries.
    try {
      await client.query("SET statement_timeout = 0");
    } catch {
      /* client may already be broken — release below still runs */
    }
    client.release();
  }
}

(async () => {
   await applyDataFixbacks();
   await checkPythonBackend();

   // ── Startup data integrity check ─────────────────────────────────────────
   // Warn ops if sponsor_canonical is empty — the register will show no data
   // until the ETL pipeline has completed at least one successful run.
   try {
     const countResult = await pool.query<{ count: string }>(
       "SELECT COUNT(*)::text AS count FROM sponsor_canonical"
     );
     const rowCount = parseInt(countResult.rows[0]?.count ?? "0", 10);
     if (rowCount === 0) {
       logger.warn(
         "[Startup] sponsor_canonical table is EMPTY. " +
         "The sponsor register will show no data until the ETL pipeline completes. " +
         "Trigger a manual refresh via POST /api/admin/ops/reconcile or ensure the nightly cron is scheduled."
       );
     } else {
       logger.info({ rowCount }, "[Startup] sponsor_canonical loaded — register is ready.");

       // ── Startup auto-reconcile guard ───────────────────────────────────────
       // If the DB has a substantial number of rows but zero ACTIVE/NEWLY_GRANTED
       // records, all statuses are stuck as REMOVED_REVOKED (common after an
       // initial bulk-load that used the legacy NOT_LISTED status, which the
       // startup DDL guard above converts to REMOVED_REVOKED).  The nightly
       // incremental diff never promotes these rows back to ACTIVE on its own,
       // because csvdiff only reports day-over-day *changes* — rows present in
       // both yesterday's and today's CSV appear in neither Additions nor
       // Deletions and are therefore invisible to the state machine.
       //
       // The fix: fire a full monitor job in the background on boot.  Phase C2
       // inside applyStateMachine() (self-heal sweep) will compare today's full
       // fingerprint set against sponsor_canonical and promote every
       // REMOVED_REVOKED row that is present in today's register back to ACTIVE.
       //
       // Threshold: only trigger when ≥50 k rows exist (real register is ~140k)
       // so we never accidentally fire on a fresh empty-ish DB.
       // Non-blocking: errors are logged but never crash the server.
       if (rowCount >= 50_000) {
         try {
           const activeResult = await pool.query<{ count: string }>(
             `SELECT COUNT(*)::text AS count
              FROM sponsor_canonical
              WHERE status IN ('ACTIVE', 'NEWLY_GRANTED')`
           );
           const activeCount = parseInt(activeResult.rows[0]?.count ?? "0", 10);
           if (activeCount === 0) {
             logger.warn(
               { rowCount, activeCount },
               "[Startup] sponsor_canonical has rows but ZERO ACTIVE/NEWLY_GRANTED — " +
               "all statuses are likely stuck as REMOVED_REVOKED. " +
               "Triggering a full monitor job on boot to run Phase C2 self-heal."
             );
             // Fire-and-forget — runs in background after server is up
             setImmediate(() => {
               runSponsorMonitorJob("startup-reconcile", true).catch((err: unknown) =>
                 logger.error(
                   { err: err instanceof Error ? err.message : String(err) },
                   "[Startup] Auto-reconcile monitor job failed (non-fatal)"
                 )
               );
             });
           } else {
             logger.info(
               { rowCount, activeCount },
               "[Startup] Status distribution looks healthy — no auto-reconcile needed."
             );
           }
         } catch (err) {
           logger.warn({ err }, "[Startup] Auto-reconcile status check failed (non-fatal) — skipping.");
         }
       }
     }
   } catch (err) {
     logger.error({ err }, "[Startup] Failed to check sponsor_canonical row count — DB may be unavailable.");
   }
   
   // Probe Redis: initialise BullMQ queues + shared cache client (no-op if Redis is unavailable)
   await initJobQueue();
   await initRedisCache();
   // One-shot cache invalidation on boot: ensures the NOT_LISTED → REMOVED_REVOKED
   // backfill is reflected in the watch list immediately on the first deploy
   // after this fix (and is a cheap no-op on subsequent restarts).
   // Flush both watches:* (per-user watch list) and sponsors:* (directory,
   // search, stats, changes) so every status-derived view immediately reflects
   // the NOT_LISTED → REMOVED_REVOKED backfill — no stale TTL window.
   try {
     const [watchesFlushed, sponsorsFlushed] = await Promise.all([
       cacheFlushPattern("watches:*"),
       cacheFlushPattern("sponsors:*"),
     ]);
     if (watchesFlushed > 0 || sponsorsFlushed > 0) {
       log(`Flushed ${watchesFlushed} watches:* + ${sponsorsFlushed} sponsors:* cache entries on boot`);
     }
   } catch (err) {
     logger.warn({ err }, "Non-blocking: status cache flush failed on boot");
   }
    setupWorkers();
    
    const server = await registerRoutes(app);

   // Report route errors to Sentry, then let our handler build the response. Must come after all
   // routes and before errorHandler. No-op when Sentry is disabled (no DSN, or NODE_ENV=test).
   if (Sentry.isEnabled()) Sentry.setupExpressErrorHandler(app);
   app.use(errorHandler);

   // importantly only setup vite in development and after
   // setting up all the other routes so the catch-all route
   // doesn't interfere with the other routes
   if (app.get("env") === "development") {
     await setupVite(app, server);
   } else {
     serveStatic(app);
   }

    // Eagerly warm the Fuse.js sponsor index so the first request after a restart
    // hits a warm index rather than triggering an on-demand full-table scan.
    // ensureIndexReady() is single-flighted, so this coexists with the same
    // call in registerRoutes() — exactly 1 full-table scan per boot.
    // Fire-and-forget: a failed warm-up degrades to the normal lazy-build path.
    ensureIndexReady().catch((err: unknown) =>
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, "[Startup] Sponsor index warm-up failed (non-fatal)")
    );

    // ALWAYS serve the app on port 5000
    // this serves both the API and the client.
    // It is the only port that is not firewalled.
    const port = 5000;
    server.listen({
      port,
      host: "0.0.0.0",
      reusePort: true,
    }, async () => {
      log(`serving on port ${port}`);
      await seedAdminUser();
      if (getOwnerEmails().size === 0) {
        logger.warn(
          "No owner configured (set OWNER_EMAILS or ADMIN_EMAIL): owner-only admin operations " +
            "(lock release, pattern deletion, user limits, user delete, metrics reset, audit log) are disabled",
        );
      }
    });

    // ── Graceful shutdown (SIGTERM/SIGINT) ───────────────────────────────────
    // HPA scale-down and deploys send SIGTERM; without a handler Node exits
    // immediately, cutting in-flight requests and BullMQ job acknowledgements.
    // Drain order: stop consuming jobs → close websockets → stop accepting
    // HTTP → release Redis/PG handles. A 15s unref'd force-exit guarantees
    // the old pod always terminates even if a long-lived SSE/keep-alive
    // connection refuses to close.
    let shuttingDown = false;
    const gracefulShutdown = (signal: NodeJS.Signals) => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info({ signal }, "[Shutdown] Graceful shutdown initiated");
      const forceExit = setTimeout(() => {
        logger.error("[Shutdown] Timed out after 15s — forcing exit");
        process.exit(1);
      }, 15_000);
      forceExit.unref();
      void (async () => {
        try {
          await shutdownWorkers();
        } catch (err) {
          logger.error({ err }, "[Shutdown] Worker shutdown failed (continuing)");
        }
        try {
          getIO()?.close();
        } catch (err) {
          logger.error({ err }, "[Shutdown] Socket.IO close failed (continuing)");
        }
        try {
          await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
          });
        } catch (err) {
          logger.error({ err }, "[Shutdown] HTTP server close failed (continuing)");
        }
        try {
          getRedis()?.disconnect();
          await pool.end();
        } catch (err) {
          logger.error({ err }, "[Shutdown] Redis/PG teardown failed (continuing)");
        }
        logger.info("[Shutdown] Clean exit");
        process.exit(0);
      })();
    };
    process.on("SIGTERM", gracefulShutdown);
    process.on("SIGINT", gracefulShutdown);
})().catch((err) => {
  // Same outcome as the previous unhandled rejection (process exits), but logged explicitly.
  logger.fatal({ err }, "[Startup] Fatal error during startup");
  process.exit(1);
});
