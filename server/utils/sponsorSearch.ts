import Fuse, { type IFuseOptions } from "fuse.js";
import { db } from "../db";
import { sponsorCanonical } from "@shared/schema";
import { inArray, sql } from "drizzle-orm";
import { logger } from "../utils/logger";

interface SponsorSearchRecord {
  id:              number;
  fingerprint:     string;
  organisationName: string;
  townCity:        string | null;
  townLower:       string; // pre-lowercased townCity — avoids per-hit alloc in town filter
  typeRating:      string | null;
  route:           string | null;
  status:          string;
  grantedAt:       string | null;
  removedAt:       string | null;
  historicalNames: string[];
}

export interface SponsorSearchResult {
  id:              number;
  fingerprint:     string;
  organisationName: string;
  townCity:        string | null;
  typeRating:      string | null;
  route:           string | null;
  status:          string;
  matchScore:      number;
  grantedAt:       string | null;
  removedAt:       string | null;
  isNew:           boolean;          // true when status === 'NEWLY_GRANTED'
  historicalNames: string[];
  source:          "index" | "db";  // "index" = Fuse.js, "db" = pg_trgm fallback
}

/** Minimal record shape served to the client as the instant-search JSON index. */
export interface SearchIndexEntry {
  id:   number;
  n:    string;        // organisationName
  c:    string | null; // townCity
  r:    string | null; // route
  t:    string | null; // typeRating
  s:    string;        // status (abbreviated key saves ~20% payload size)
}

// ── Index state ───────────────────────────────────────────────────────────────
let fuseIndex: Fuse<SponsorSearchRecord> | null = null;
let rawRecords: SponsorSearchRecord[] = []; // kept for the JSON search-index export
let indexRecordCount = 0;  // guards against empty-index false-positives
let indexBuiltAt: number = 0;
let indexVersion = 0;  // incremented on each rebuild for cache busting

// Single rebuild promise — deduplicates all concurrent callers onto one DB fetch.
// Without this, N concurrent requests at cold-start each trigger a full table scan.
let rebuildPromise: Promise<void> | null = null;

// Cached projection for getIndexData(), keyed by indexVersion.
// Rebuilding the 124k-entry {id,n,c,r,t,s} array on every cache miss is O(N)
// alloc per request; the route layer already memoizes serialized bytes, so
// memoizing the array here removes the remaining per-miss map cost.
let indexDataCache: SearchIndexEntry[] | null = null;
let indexDataCacheVersion = -1;

/**
 * Returns the minimal flat array used to power client-side instant search.
 * Caller must call ensureIndexReady() first to guarantee the data is populated.
 */
export function getIndexData(): SearchIndexEntry[] {
  if (indexDataCache !== null && indexDataCacheVersion === indexVersion) {
    return indexDataCache;
  }
  const mapped: SearchIndexEntry[] = rawRecords.map((r) => ({
    id: r.id,
    n:  r.organisationName,
    c:  r.townCity,
    r:  r.route,
    t:  r.typeRating,
    s:  r.status,
  }));
  // Fixed order, so unchanged data always serialises to the same bytes (and the same ETag).
  mapped.sort((a, b) => a.id - b.id);
  indexDataCache = mapped;
  indexDataCacheVersion = indexVersion;
  return mapped;
}

const FUSE_OPTIONS: IFuseOptions<SponsorSearchRecord> = {
  keys: [
    { name: "organisationName", weight: 0.6 },
    { name: "historicalNames",  weight: 0.2 },
    { name: "townCity",         weight: 0.2 },
  ],
  threshold: 0.3,
  includeScore: true,
  shouldSort: true,
};

// ── Index build ───────────────────────────────────────────────────────────────

/**
 * Rebuilds the in-memory Fuse index from sponsor_canonical.
 * Only indexes ACTIVE and NEWLY_GRANTED records — GRACE_PERIOD and
 * REMOVED_REVOKED companies are intentionally excluded from search results
 * so users cannot accidentally rely on a revoked sponsor's licence status.
 */
export async function rebuildSponsorIndex(): Promise<void> {
  const buildStart = Date.now();
  const records = await db
    .select({
      id:               sponsorCanonical.id,
      fingerprint:      sponsorCanonical.fingerprint,
      organisationName: sponsorCanonical.currentName,
      townCity:         sponsorCanonical.townCity,
      typeRating:       sponsorCanonical.typeRating,
      route:            sponsorCanonical.route,
      status:           sponsorCanonical.status,
      grantedAt:        sponsorCanonical.grantedAt,
      removedAt:        sponsorCanonical.removedAt,
      historicalNames:  sponsorCanonical.historicalNames,
    })
    .from(sponsorCanonical)
    .where(inArray(sponsorCanonical.status, ["ACTIVE", "NEWLY_GRANTED"]));

  const searchRecords: SponsorSearchRecord[] = records.map((r) => ({
    id:               r.id,
    fingerprint:      r.fingerprint,
    organisationName: r.organisationName,
    townCity:         r.townCity,
    townLower:        (r.townCity ?? "").toLowerCase(),
    typeRating:       r.typeRating,
    route:            r.route,
    status:           r.status,
    grantedAt:        r.grantedAt,
    removedAt:        r.removedAt ? String(r.removedAt) : null,
    historicalNames:  r.historicalNames || [],
  }));

  fuseIndex = new Fuse(searchRecords, FUSE_OPTIONS);
  rawRecords = searchRecords;  // store for getIndexData()
  indexDataCache = null; // invalidate memoized projection; rebuilt lazily on next getIndexData()
  indexRecordCount = searchRecords.length;
  indexVersion++;
  indexBuiltAt = Date.now();
  logger.info(
    `[SponsorSearch] Index rebuilt: ${indexRecordCount} records ` +
    `(ACTIVE + NEWLY_GRANTED only) in ${Date.now() - buildStart}ms`,
  );
}



/**
 * Ensures the index is ready before serving a search request.
 *
 * All concurrent callers that arrive while a rebuild is in progress await
 * the *same* promise rather than each kicking off their own full-table scan.
 * This collapses N parallel cold-start DB hits into exactly 1.
 */
export async function ensureIndexReady(): Promise<void> {
  if (fuseIndex !== null && indexRecordCount > 0) return; // fast path — already warm
  if (rebuildPromise) return rebuildPromise;               // deduplicate concurrent callers
  rebuildPromise = rebuildSponsorIndex().finally(() => {
    rebuildPromise = null;
  });
  return rebuildPromise;
}

export function isIndexReady(): boolean {
  return fuseIndex !== null && indexRecordCount > 0;
}

export function getIndexVersion(): number {
  return indexVersion;
}

// Health monitoring for search system (Fix 2.1)
export function getIndexHealth(): {
  ready: boolean;
  recordCount: number;
  lastBuilt: string | null;
  buildInProgress: boolean;
  dbConnected: boolean;
} {
  const lastBuiltAt = indexBuiltAt > 0 ? new Date(indexBuiltAt).toISOString() : null;
  return {
    ready: isIndexReady(),
    recordCount: indexRecordCount,
    lastBuilt: lastBuiltAt,
    buildInProgress: !!rebuildPromise,
    dbConnected: !!db,
  };
}

// ── Search ────────────────────────────────────────────────────────────────────

export interface SearchOptions {
  status?: string;   // e.g. "ACTIVE" | "NEWLY_GRANTED" | "REMOVED_REVOKED" | "GRACE_PERIOD"
  town?: string;     // partial, case-insensitive
  page?: number;     // 1-based
  limit?: number;
}

export interface PagedSearchResult {
  results: SponsorSearchResult[];
  total: number;
  page: number;
  totalPages: number;
}

/**
 * Fuse.js in-memory fuzzy search with optional status/town filtering and pagination.
 * Oversamples adaptively (5× unfiltered, 2× filtered) before filtering so
 * post-filter pages stay full without scoring discarded candidates.
 * Returns null if the index is cold/empty — caller should fall back to searchSponsorsFallback().
 */
export function searchSponsors(
  query: string,
  options: SearchOptions = {},
): PagedSearchResult | null {
  if (!fuseIndex || indexRecordCount === 0) return null;

  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return { results: [], total: 0, page: 1, totalPages: 1 };
  }

  const { status, town, page = 1, limit = 20 } = options;
  // Clamp defensively (routes already clamp to 50, but direct callers may not).
  const safeLimit = Math.min(Math.max(1, limit), 50);
  // Adaptive oversample: unfiltered queries need 5x headroom for stable pages;
  // filtered queries discard most oversampled hits, so 2x is enough and halves
  // Fuse scoring CPU (Fuse scores every candidate up to the limit).
  const oversample = Math.min(safeLimit * (status || town ? 2 : 5), 500);

  let hits = fuseIndex.search(trimmed, { limit: oversample });

  if (status) {
    hits = hits.filter((r) => r.item.status === status);
  }
  if (town) {
    const t = town.trim().toLowerCase();
    if (t.length > 0) {
      hits = hits.filter((r) => r.item.townLower.includes(t));
    }
  }

  const total = hits.length;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const offset = (safePage - 1) * safeLimit;
  const pageHits = hits.slice(offset, offset + safeLimit);

  return {
    results: pageHits.map((r) => ({
      id:               r.item.id,
      fingerprint:      r.item.fingerprint,
      organisationName: r.item.organisationName,
      townCity:         r.item.townCity,
      typeRating:       r.item.typeRating,
      route:            r.item.route,
      status:           r.item.status,
      matchScore:       Math.round((1 - (r.score ?? 1)) * 100),
      grantedAt:        r.item.grantedAt,
      removedAt:        r.item.removedAt,
      isNew:            r.item.status === "NEWLY_GRANTED",
      historicalNames:  r.item.historicalNames,
      source:           "index",
    })),
    total,
    page: safePage,
    totalPages,
  };
}

/**
 * PostgreSQL pg_trgm trigram similarity search with optional status/town filtering and pagination.
 *
 * Used when the Fuse index has not yet been built (server cold start,
 * first boot before any sync has run, or after a failed rebuild).
 * Requires migration 0003 (CREATE EXTENSION pg_trgm +
 * GIN indexes on current_name and town_city) plus 0027
 * (GIN on array_to_string(historical_names, ' ')).
 * Single roundtrip: COUNT(*) OVER() carries the total on every row so the
 * old data+count double scan is halved.
 */
export async function searchSponsorsFallback(
  query: string,
  options: SearchOptions = {},
): Promise<PagedSearchResult> {
  const { status, town, page = 1, limit = 20 } = options;
  const safeLimit = Math.min(Math.max(1, limit), 50);
  const safePage = Math.max(1, page);
  const offset = (safePage - 1) * safeLimit;

  // Clamp query length: a trigram index generates ~(N-2) trigrams for a query of
  // length N. Beyond 200 chars there is no accuracy gain, only extra CPU work.
  // All values below are passed as Drizzle sql`${}` parameters — fully
  // parameterized, no string interpolation into the SQL text.
  const safeQuery = query.slice(0, 200);

  // Build dynamic WHERE clauses
  const statusFilter = status
    ? sql`AND status = ${status}`
    : sql`AND status IN ('ACTIVE', 'NEWLY_GRANTED')`;

  const townFilter = town
    ? sql`AND town_city ILIKE ${"%" + town + "%"}`
    : sql``;

  try {
    // Historical-names match uses array_to_string() (not UNNEST + EXISTS) so the
    // predicate hits idx_sc_trgm_hist from 0027 instead of seq-scanning.
    // COALESCE guards NULL historical_names (old rows) — '' never matches %.
    const rows = await db.execute(sql`
        SELECT
          id,
          fingerprint,
          current_name        AS "organisationName",
          town_city           AS "townCity",
          type_rating         AS "typeRating",
          route,
          status,
          granted_at          AS "grantedAt",
          removed_at          AS "removedAt",
          historical_names    AS "historicalNames",
          GREATEST(
            similarity(current_name, ${safeQuery}),
            similarity(COALESCE(array_to_string(historical_names, ' '), ''), ${safeQuery})
          ) AS match_score,
          COUNT(*) OVER() AS total
        FROM sponsor_canonical
        WHERE
          (
            current_name % ${safeQuery}
            OR COALESCE(array_to_string(historical_names, ' '), '') % ${safeQuery}
          )
          ${statusFilter}
          ${townFilter}
        ORDER BY match_score DESC
        LIMIT ${safeLimit} OFFSET ${offset}
      `);

    const dataRows = (rows.rows as any[]);
    // COUNT(*) OVER() arrives as bigint→string via node-postgres; Number() normalizes.
    const total: number = dataRows.length > 0 ? Number(dataRows[0].total ?? 0) : 0;
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));

    return {
      results: dataRows.map((r) => ({
        id:               r.id,
        fingerprint:      r.fingerprint,
        organisationName: r.organisationName,
        townCity:         r.townCity ?? null,
        typeRating:       r.typeRating ?? null,
        route:            r.route ?? null,
        status:           r.status,
        matchScore:       Math.round((parseFloat(r.match_score) || 0) * 100),
        grantedAt:        r.grantedAt ?? null,
        removedAt:        r.removedAt ?? null,
        isNew:            r.status === "NEWLY_GRANTED",
        historicalNames:  r.historicalNames || [],
        source:           "db",
      })),
      total,
      page: safePage,
      totalPages,
    };
  } catch (err: unknown) {
    // pg_trgm extension not installed yet (migration pending) — return empty
    // rather than crashing the request handler.
    logger.error({ err: err instanceof Error ? err.message : err }, "[SponsorSearch] pg_trgm fallback failed:");
    return { results: [], total: 0, page: 1, totalPages: 1 };
  }
}

/**
 * Searches REMOVED_REVOKED sponsors using pg_trgm trigram similarity.
 *
 * Called only when the primary active-sponsor search returns zero results,
 * so users searching for a revoked employer can still find the historical
 * record and be shown a subscription CTA for re-activation alerts.
 * Limited to 10 results — these are secondary, not the main search path.
 */
export async function searchRevokedSponsors(
  query: string,
  limit = 10,
): Promise<SponsorSearchResult[]> {
  const safeQuery = query.slice(0, 200);
  const safeLimit = Math.min(Math.max(1, limit), 50);
  try {
    const rows = await db.execute(sql`
      SELECT
        id,
        fingerprint,
        current_name        AS "organisationName",
        town_city           AS "townCity",
        type_rating         AS "typeRating",
        route,
        status,
        granted_at          AS "grantedAt",
        removed_at          AS "removedAt",
        historical_names    AS "historicalNames",
        GREATEST(
          similarity(current_name, ${safeQuery}),
          similarity(COALESCE(array_to_string(historical_names, ' '), ''), ${safeQuery})
        ) AS match_score
      FROM sponsor_canonical
      WHERE
        status = 'REMOVED_REVOKED'
        AND (
          current_name % ${safeQuery}
          OR COALESCE(array_to_string(historical_names, ' '), '') % ${safeQuery}
        )
      ORDER BY match_score DESC
      LIMIT ${safeLimit}
    `);

    return (rows.rows as any[]).map((r) => ({
      id:               r.id,
      fingerprint:      r.fingerprint,
      organisationName: r.organisationName,
      townCity:         r.townCity ?? null,
      typeRating:       r.typeRating ?? null,
      route:            r.route ?? null,
      status:           r.status,
      matchScore:       Math.round((parseFloat(r.match_score) || 0) * 100),
      grantedAt:        r.grantedAt ?? null,
      removedAt:        r.removedAt ?? null,
      isNew:            false,
      historicalNames:  r.historicalNames || [],
      source:           "db" as const,
    }));
   } catch (err: unknown) {
    logger.error({ err: err instanceof Error ? err.message : err }, "[SponsorSearch] searchRevokedSponsors failed:");
    return [];
  }
}

// Performance optimization: Index warmup strategy (Long-term)
export async function warmupIndex(): Promise<void> {
  try {
    logger.info('[SponsorSearch] Starting index warmup...');
    await ensureIndexReady();
    logger.info('[SponsorSearch] Index warmup complete');
  } catch (error) {
    logger.error({ err: error }, '[SponsorSearch] Index warmup failed:');
    // Don't throw - allow app to start even if warmup fails
  }
}
