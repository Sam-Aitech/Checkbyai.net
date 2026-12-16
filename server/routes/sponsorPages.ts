import type { Express, Response } from "express";
import { db } from "../db";
import { sql, eq, inArray, desc, and } from "drizzle-orm";
import { sponsorCanonical, sponsorChanges, sponsorEnrichment, dailyDigest, monitorJobRuns } from "@shared/schema";
import { isUsableEnrichmentStatus } from "@shared/enrichmentStatus";
import { cacheGet, cacheSet } from "../utils/redisClient";
import { getAppUrl } from "../utils/appUrl";
import { ensureIndexReady, getIndexData, getIndexVersion, type SearchIndexEntry } from "../utils/sponsorSearch";
import { success } from "../lib/response";
import { asyncHandler } from "../lib/errorHandler";
import { ApiError } from "../lib/apiError";
import { csvRow } from "../utils/csvSafe";
import { csvExportLimiter } from "../middleware/rateLimiter";

/** URL-safe slug from a display string — used to build readable /sponsor/{id}/{slug} URLs. */
export function toSlug(str: string): string {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")  // strip diacritics
    .replace(/[^a-z0-9\s]/g, "")      // keep only alphanumeric + spaces
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")   // collapse runs of hyphens to a single hyphen
    .replace(/-$/, "")     // strip the (now at most single) trailing hyphen
    .slice(0, 80);
}

export const SITEMAP_PAGE_SIZE = 45_000;
// Every public canonical sponsor history is indexable, including revoked and
// under-review records. One predicate is shared by both counts and leaf queries.
export const PUBLIC_SPONSOR_STATUSES = ["ACTIVE", "NEWLY_GRANTED", "REMOVED_REVOKED", "GRACE_PERIOD"];
export const publicSponsorPredicate = () => inArray(sponsorCanonical.status, PUBLIC_SPONSOR_STATUSES);

export async function sponsorSitemapPaths(): Promise<string[]> {
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` })
    .from(sponsorCanonical).where(publicSponsorPredicate());
  return Array.from({ length: Math.ceil(count / SITEMAP_PAGE_SIZE) }, (_, i) => `/sitemap-sponsors-${i}.xml`);
}

/** Await res.write backpressure so CSV chunks never buffer unboundedly. */
function waitForDrain(res: Response): Promise<void> {
  return new Promise((resolve) => res.once("drain", resolve));
}

// In-process memo of the serialized search-index envelope. The endpoint's
// data is ~10MB; without this, every Redis *hit* still paid a full
// JSON.stringify via success()/res.json on the event loop. Keyed by index
// version — a rebuild bumps the version and replaces the memo.
let serializedSearchIndex: { version: number; body: string } | null = null;

export function registerSponsorPageRoutes(app: Express): void {

  // ── Sponsor detail JSON API ───────────────────────────────────────────────
  // Public — no auth required. Cached 1 hr in Redis.
  app.get("/api/sponsors/detail/:id", asyncHandler(async (req: any, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id) || id <= 0) {
      throw new ApiError(400, "Invalid sponsor ID.");
    }

    const cacheKey = `sponsors:detail:${id}`;
    const cached = await cacheGet<object>(cacheKey);
    if (cached) {
      success(res, cached);
      return;
    }

    const [sponsor] = await db
      .select()
      .from(sponsorCanonical)
      .where(eq(sponsorCanonical.id, id))
      .limit(1);

    if (!sponsor) throw new ApiError(404, "Sponsor not found.");

    const [recentChanges, countResult, enrichmentRows] = await Promise.all([
      db
        .select({
          changeType:    sponsorChanges.changeType,
          snapshotDate:  sponsorChanges.snapshotDate,
          previousValue: sponsorChanges.previousValue,
          newValue:      sponsorChanges.newValue,
          detectedAt:    sponsorChanges.detectedAt,
        })
        .from(sponsorChanges)
        .where(eq(sponsorChanges.fingerprint, sponsor.fingerprint))
        .orderBy(desc(sponsorChanges.detectedAt))
        .limit(3),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(sponsorChanges)
        .where(eq(sponsorChanges.fingerprint, sponsor.fingerprint)),
      db
        .select()
        .from(sponsorEnrichment)
        .where(eq(sponsorEnrichment.fingerprint, sponsor.fingerprint))
        .limit(1),
    ]);

    const totalChanges = countResult[0]?.total ?? 0;
    const rawEnrichment = enrichmentRows[0];
    const enrichment = isUsableEnrichmentStatus(rawEnrichment?.scrapeStatus) ? rawEnrichment : null;

    const payload = { ...sponsor, recentChanges, totalChanges, enrichment };
    await cacheSet(cacheKey, payload, 3600);
    res.set("Cache-Control", "public, max-age=300");
    success(res, payload);
  }));

  // ── Sponsor sitemap index ─────────────────────────────────────────────────
  // Points to /sitemap-sponsors-0.xml, /sitemap-sponsors-1.xml, …
  app.get("/sitemap-sponsors.xml", asyncHandler(async (_req: any, res) => {
    const paths = await sponsorSitemapPaths();
    const today = new Date().toISOString().split("T")[0];
    const base = getAppUrl();

    const entries = paths.map((leaf) =>
      `  <sitemap>\n    <loc>${base}${leaf}</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`
    ).join("\n");

    res.set("Content-Type", "application/xml");
    res.set("Cache-Control", "public, max-age=43200");
    res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `${entries}\n` +
      `</sitemapindex>`
    );
  }));

  // ── Per-page sponsor sitemap ──────────────────────────────────────────────
  // Each page covers 45k sponsors. Served with 12hr HTTP cache.
  app.get("/sitemap-sponsors-:page.xml", asyncHandler(async (req: any, res) => {
    const page = Number(req.params.page);
    if (!/^\d+$/.test(req.params.page) || !Number.isSafeInteger(page) || page < 0 || page > 99) {
      res.status(400).send("Invalid page");
      return;
    }

    const offset = page * SITEMAP_PAGE_SIZE;
    const today = new Date().toISOString().split("T")[0];
    const base = getAppUrl();

    const sponsors = await db
      .select({
        id:          sponsorCanonical.id,
        currentName: sponsorCanonical.currentName,
        lastSeen:    sponsorCanonical.lastSeen,
      })
      .from(sponsorCanonical)
      .where(publicSponsorPredicate())
      .orderBy(sponsorCanonical.id)
      .limit(SITEMAP_PAGE_SIZE)
      .offset(offset);

    if (sponsors.length === 0) {
      res.status(404).send("No sponsors for this page");
      return;
    }

    // Stream entries in batches instead of map().join(): the old approach
    // materialised the entire ~45k-entry page as one 4MB+ string (plus a
    // second copy in the template concat) before the first byte went out.
    res.set("Content-Type", "application/xml");
    res.set("Cache-Control", "public, max-age=43200");
    res.write(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
    );

    let batch = "";
    sponsors.forEach((s, i) => {
      const slug = toSlug(s.currentName);
      batch +=
        `  <url>\n` +
        `    <loc>${base}/sponsor/${s.id}/${slug}</loc>\n` +
        `    <lastmod>${s.lastSeen || today}</lastmod>\n` +
        `    <changefreq>weekly</changefreq>\n` +
        `    <priority>0.6</priority>\n` +
        `  </url>\n`;
      if ((i + 1) % 1_000 === 0) {
        res.write(batch);
        batch = "";
      }
    });
    res.end(batch + `</urlset>`);
  }));

  // ── Client-side instant search index ────────────────────────────────────
  // Returns a compact JSON array used by the browser for zero-latency search.
  // Backed by the same in-memory Fuse.js dataset — no extra DB query when warm.
  // The gzip compression middleware (level 6) reduces ~10MB → ~1.5MB in transit.
  // Cached 12hr in Redis + HTTP (CDN-friendly). Invalidated on nightly index rebuild.
  app.get("/api/sponsors/search-index.json", asyncHandler(async (req: any, res) => {
    const version = getIndexVersion();
    const etag = `"search-v${version}"`;

    // ETag equals the index version, so a rebuild always busts the cache.
    // Early 304 BEFORE any serialization: previously repeat visitors still
    // paid JSON.stringify(~10MB) on the event loop even when the client
    // already had the bytes (express only evaluates freshness inside res.send,
    // after the body is built).
    if (req.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }

    // Warm memo: serve the exact bytes of the last serialization.
    if (serializedSearchIndex?.version === version) {
      res.set("Content-Type", "application/json; charset=utf-8");
      res.set("Cache-Control", "public, max-age=300");
      res.set("ETag", etag);
      res.send(serializedSearchIndex.body);
      return;
    }

    const cacheKey = `sponsors:search-index-json:v${version}`;
    let data = await cacheGet<SearchIndexEntry[]>(cacheKey);
    if (!data) {
      await ensureIndexReady();
      data = getIndexData();
      await cacheSet(cacheKey, data, 300);
    }

    const body = JSON.stringify({ success: true, data });
    serializedSearchIndex = { version, body };

    res.set("Content-Type", "application/json; charset=utf-8");
    res.set("Cache-Control", "public, max-age=300");
    res.set("ETag", etag);
    res.send(body);
  }));

  // ── Recently revoked ─────────────────────────────────────────────────────
  // Public feed of the 7 most recently revoked sponsors. Used by the homepage
  // "Recently Revoked" widget. Cached 1 hr — flushed by nightly monitor job.
  app.get("/api/sponsors/recently-revoked", asyncHandler(async (_req: any, res) => {
    const cacheKey = "sponsors:recently-revoked";
    const cached = await cacheGet<object[]>(cacheKey);
    if (cached) {
      success(res, cached);
      return;
    }

    const sponsors = await db
      .select({
        id:          sponsorCanonical.id,
        currentName: sponsorCanonical.currentName,
        townCity:    sponsorCanonical.townCity,
        route:       sponsorCanonical.route,
        removedAt:   sponsorCanonical.removedAt,
      })
      .from(sponsorCanonical)
      .where(eq(sponsorCanonical.status, "REMOVED_REVOKED"))
      .orderBy(sql`${sponsorCanonical.removedAt} DESC NULLS LAST, ${sponsorCanonical.id} DESC`)
      .limit(7);

    await cacheSet(cacheKey, sponsors, 3600);
    res.set("Cache-Control", "public, max-age=300");
    success(res, sponsors);
  }));

  // ── Nightly run stats ─────────────────────────────────────────────────────
  // Powers the live stats bar on the homepage. Returns total active sponsors,
  // last run date, and change counts from the most recent daily_digest row.
  // Falls back gracefully when no digest row exists yet.
  // Cached 1hr — same cadence as the nightly job.
  app.get("/api/sponsors/nightly-stats", asyncHandler(async (_req: any, res) => {
    const cacheKey = "sponsors:nightly-stats";
    const cached = await cacheGet<object>(cacheKey);
    if (cached) {
      res.set("Cache-Control", "public, max-age=300");
      success(res, cached);
      return;
    }

    const [countResult, digestRows, revokedResult, lastRunRows] = await Promise.all([
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(sponsorCanonical)
        .where(inArray(sponsorCanonical.status, ["ACTIVE", "NEWLY_GRANTED"])),
      // Only fetch the digest that is actively displayed on the landing page —
      // this ensures zero-change days don't overwrite a meaningful digest.
      db
        .select({
          snapshotDate:  dailyDigest.snapshotDate,
          addedCount:    dailyDigest.addedCount,
          removedCount:  dailyDigest.removedCount,
          updatedCount:  dailyDigest.updatedCount,
        })
        .from(dailyDigest)
        .where(eq(dailyDigest.displayedOnLanding, true))
        .orderBy(desc(dailyDigest.snapshotDate))
        .limit(1),
      // Count revocations in the last 12 months — trust signal for the homepage.
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(sponsorCanonical)
        .where(
          sql`status = 'REMOVED_REVOKED'
              AND removed_at IS NOT NULL
              AND removed_at >= (CURRENT_DATE - INTERVAL '12 months')`
        ),
      // Query the actual last successful cron/manual run date from monitor_job_runs.
      // This powers the "Register last checked" stat — shows when the job actually ran,
      // independent of which digest is displayed.
      db
        .select({ runDate: monitorJobRuns.runDate })
        .from(monitorJobRuns)
        .where(eq(monitorJobRuns.status, "success"))
        .orderBy(desc(monitorJobRuns.runDate))
        .limit(1),
    ]);

    const totalActive          = countResult[0]?.total ?? 0;
    const revokedLast12Months  = revokedResult[0]?.total ?? 0;
    const latest               = digestRows[0] ?? null;
    const today = new Date().toISOString().split("T")[0];
    const lastRunDate = lastRunRows[0]?.runDate ?? latest?.snapshotDate ?? today;
    const staleDays = lastRunDate
      ? Math.max(0, Math.round((Date.parse(today) - Date.parse(lastRunDate)) / 86400000))
      : 0;

    // The displayed digest intentionally stays pinned to the last day with
    // real changes (see query comment above) — so on a run of zero-change
    // days, addedCount/removedCount/changesCount below describe THAT old
    // day, not today's run. isDigestCurrent tells the frontend whether it's
    // safe to caption those numbers "in last nightly run" or whether it
    // needs to say "as of {digestDate}" instead, so old numbers never get
    // mistaken for today's.
    const digestDate = latest?.snapshotDate ?? null;
    const isDigestCurrent = !!(digestDate && lastRunDate && digestDate === lastRunDate);

    const payload = {
      totalActive,
      lastRunDate,
      digestDate,
      isDigestCurrent,
      addedCount:           latest?.addedCount    ?? 0,
      removedCount:         latest?.removedCount  ?? 0,
      changesCount:         latest?.updatedCount  ?? 0,
      revokedLast12Months,
      staleDays,
    };
    // Cache for 5 minutes — balances freshness with DB load.
    // Flushed immediately by sponsorMonitorJob after each nightly run.
    await cacheSet(cacheKey, payload, 300);
    res.set("Cache-Control", "public, max-age=300");
    success(res, payload);
  }));

  // ── Latest notable change ─────────────────────────────────────────────────
  // Powers the "recent alert" activity toast on the homepage.
  // Returns the single most recent high-signal change (revocation, downgrade,
  // or upgrade) with the sponsor's display name. Cached 1hr.
  app.get("/api/sponsors/latest-change", asyncHandler(async (_req: any, res) => {
    const cacheKey = "sponsors:latest-change";
    const cached = await cacheGet<object>(cacheKey);
    if (cached) {
      res.set("Cache-Control", "public, max-age=300");
      success(res, cached);
      return;
    }

    const rows = await db
      .select({
        changeType:    sponsorChanges.changeType,
        previousValue: sponsorChanges.previousValue,
        newValue:      sponsorChanges.newValue,
        detectedAt:    sponsorChanges.detectedAt,
        companyName:   sponsorCanonical.currentName,
        companyId:     sponsorCanonical.id,
      })
      .from(sponsorChanges)
      .innerJoin(sponsorCanonical, eq(sponsorCanonical.fingerprint, sponsorChanges.fingerprint))
      .where(inArray(sponsorChanges.changeType, ["REMOVED_REVOKED", "DOWNGRADED", "UPGRADED"]))
      .orderBy(sql`${sponsorChanges.detectedAt} DESC NULLS LAST, ${sponsorChanges.id} DESC`)
      .limit(1);

    const payload = rows[0] ?? null;
    await cacheSet(cacheKey, payload, 3600);
    res.set("Cache-Control", "public, max-age=300");
    success(res, payload);
  }));

  // ── Public CSV export ─────────────────────────────────────────────────────
  // Full current register (ACTIVE + NEWLY_GRANTED) as a downloadable CSV.
  // UTF-8 BOM prepended so Excel opens it correctly without manual encoding steps.
  // 5 downloads/hour per IP; 12hr HTTP cache for CDN.
  //
  // Streams in keyset-paginated 5k-row chunks (ORDER BY current_name, id via
  // idx_sc_current_name_id) instead of materialising all ~140k rows + a ~14MB
  // joined string on the event loop. Backpressure-aware: each chunk awaits
  // 'drain' when the socket is full, and stops immediately if the client
  // disconnects mid-download.
  app.get("/api/sponsors/export.csv", csvExportLimiter, asyncHandler(async (_req: any, res) => {
    const today = new Date().toISOString().split("T")[0];
    const CHUNK_SIZE = 5_000;

    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="uk-licensed-sponsors-${today}.csv"`);
    res.set("Cache-Control", "public, max-age=43200");
    res.write("\uFEFF" + "Organisation Name,Town/City,Type & Rating,Route,Status,Licence Granted\r\n");

    let clientClosed = false;
    res.on("close", () => { clientClosed = true; });

    let lastName = "";
    let lastId = 0;

    for (;;) {
      if (clientClosed) return;

      const chunk = await db.execute(sql`
        SELECT
          id,
          current_name   AS name,
          town_city      AS town,
          type_rating    AS type_rating,
          route,
          status,
          granted_at
        FROM sponsor_canonical
        WHERE status IN ('ACTIVE', 'NEWLY_GRANTED')
          AND (current_name, id) > (${lastName}, ${lastId})
        ORDER BY current_name ASC, id ASC
        LIMIT ${CHUNK_SIZE}
      `);

      const rows = chunk.rows as any[];
      if (rows.length === 0) break;

      let buf = "";
      for (const r of rows) {
        // Every cell goes through csvCell: formula-prefixed values (= + - @, tab, CR) are neutralised.
        buf += csvRow([
          r.name,
          r.town,
          r.type_rating,
          r.route,
          r.status,
          r.granted_at ? String(r.granted_at).slice(0, 10) : "",
        ]);
      }
      if (!res.write(buf)) await waitForDrain(res);

      const last = rows[rows.length - 1];
      lastName = last.name;
      lastId = last.id;
      if (rows.length < CHUNK_SIZE) break;
    }

    res.end();
  }));
}
