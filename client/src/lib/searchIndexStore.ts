import { normaliseIndex, type IndexEntry } from "./sponsorSearch";

export interface SearchIndexStore {
  /** The loaded index, or null while it is loading or after it failed. */
  current(): IndexEntry[] | null;
  /** Loads the index once and shares it; a failed load resolves to null and can be retried. */
  load(): Promise<IndexEntry[] | null>;
}

export function createSearchIndexStore(fetchIndex: () => Promise<Response>): SearchIndexStore {
  let index: IndexEntry[] | null = null;
  let pending: Promise<IndexEntry[] | null> | null = null;

  const request = async (): Promise<IndexEntry[] | null> => {
    try {
      const res = await fetchIndex();
      const rows = res.ok ? normaliseIndex(await res.json()) : [];
      // The register is never empty. Treating an error or empty reply as "loaded" would tell
      // people that a licensed sponsor does not exist.
      index = rows.length > 0 ? rows : null;
    } catch {
      index = null;
    } finally {
      pending = null;
    }
    return index;
  };

  return {
    current: () => index,
    load: () => (index !== null ? Promise.resolve(index) : (pending ??= request())),
  };
}
