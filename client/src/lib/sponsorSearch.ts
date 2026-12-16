// Client-side sponsor search over the pre-loaded register index, plus the slug used in detail URLs.

/** One row of /api/sponsors/search-index.json (short keys keep the payload small). */
export interface IndexEntry {
  id: number;
  n: string;
  c: string | null;
  r: string | null;
  t: string | null;
  s: string;
}

export interface SponsorSearchResult {
  id: number;
  fingerprint: string;
  organisationName: string;
  townCity: string | null;
  typeRating: string | null;
  route: string | null;
  status: string;
  matchScore: number;
  grantedAt: string | null;
  isNew: boolean;
}

export function toSponsorSlug(name: string | null | undefined): string {
  if (!name) return "";
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80);
}

/** The route may answer with a bare array or the { success, data } envelope; anything else is empty. */
export function normaliseIndex(payload: unknown): IndexEntry[] {
  if (Array.isArray(payload)) return payload as IndexEntry[];
  const data = (payload as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data as IndexEntry[]) : [];
}

export function clientSearch(index: readonly IndexEntry[], query: string, limit = 20): SponsorSearchResult[] {
  const q = query.toLowerCase();
  const hits: Array<{ entry: IndexEntry; score: number }> = [];
  for (const entry of index) {
    const name = entry.n.toLowerCase();
    if (name.includes(q)) hits.push({ entry, score: name.startsWith(q) ? 2 : 1 });
  }
  return hits
    .sort((a, b) => b.score - a.score || a.entry.n.localeCompare(b.entry.n))
    .slice(0, limit)
    .map(({ entry, score }) => ({
      id: entry.id,
      fingerprint: String(entry.id),
      organisationName: entry.n,
      townCity: entry.c,
      typeRating: entry.t,
      route: entry.r,
      status: entry.s,
      matchScore: score === 2 ? 100 : 60,
      grantedAt: null,
      isNew: entry.s === "NEWLY_GRANTED",
    }));
}
