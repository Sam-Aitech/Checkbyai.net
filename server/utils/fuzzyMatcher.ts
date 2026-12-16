import stringSimilarity from "string-similarity";
import { generateFingerprint, normalizeName } from "./sponsorListFetcher";

export interface CompanyRecord {
  organisationName: string;
  townCity: string | null;
  county?: string | null;
  route: string | null;
  fingerprint: string;
  typeRating?: string | null;
}

/**
 * Configuration for fuzzy matching
 */
export interface FuzzyMatchConfig {
  /** Threshold for considering two names as a match (0.0-1.0) */
  nameThreshold: number;
  /** Require exact town match */
  requireExactTown: boolean;
  /** Require exact route match */
  requireExactRoute: boolean;
}

/**
 * Default configuration for company reconciliation
 * Prioritizes avoiding false positives over catching all renames
 */
export const DEFAULT_FUZZY_CONFIG: FuzzyMatchConfig = {
  nameThreshold: 0.88, // High threshold to avoid false merges
  requireExactTown: true,
  requireExactRoute: true,
};

/**
 * Normalize a string for comparison by removing company suffixes and extra whitespace
 */
function normalizeForComparison(str: string): string {
  return normalizeName(str);
}

/**
 * Check if two company records are a fuzzy match indicating they represent
 * the same entity despite minor name/formatting differences
 */
export function areCompaniesFuzzyMatch(
  prev: CompanyRecord,
  curr: CompanyRecord,
  config: FuzzyMatchConfig = DEFAULT_FUZZY_CONFIG
): boolean {
  // Early exit if fingerprint already matches (exact match)
  if (prev.fingerprint === curr.fingerprint) {
    return true;
  }

  // If we require exact town match and they differ, not a match
  if (config.requireExactTown && prev.townCity !== curr.townCity) {
    return false;
  }

  // If we require exact route match and they differ, not a match
  if (config.requireExactRoute && prev.route !== curr.route) {
    return false;
  }

  // Compare normalized names using string similarity
  const prevNameNormalized = normalizeForComparison(prev.organisationName);
  const currNameNormalized = normalizeForComparison(curr.organisationName);

  const similarity = stringSimilarity.compareTwoStrings(
    prevNameNormalized,
    currNameNormalized
  );

  return similarity >= config.nameThreshold;
}

/**
 * A register row as seen by relocation pairing: a removed (GRACE_PERIOD)
 * canonical row on one side, a newly inserted row on the other.
 */
export interface RelocationCandidate {
  fp: string;
  name: string;
  town: string | null;
  route: string | null;
}

export interface RelocationPair {
  oldFp: string;
  newFp: string;
  routeChanged: boolean;
}

const sameName = (name: string): string => name.trim().toLowerCase();
const sameRoute = (route: string | null): string => (route ?? "").trim().toLowerCase();

/**
 * Pair removed rows with added rows that carry the identical organisation name
 * (case/whitespace-insensitive) but a different fingerprint — i.e. the sponsor
 * moved town and/or route, which changes the `name|town|route` fingerprint.
 *
 * The raw name is deliberately stricter than normalizeName(): suffix variants
 * ("Ltd" vs "Limited") are left to the similarity-based rename pass, so this
 * pass cannot merge two different organisations. Replaying the 2026-09
 * register snapshots, every same-normalised-name pair was also raw-identical.
 *
 * Pairing is one-to-one and greedy: same-route candidates first, so each route
 * of a multi-route sponsor follows its own row, then any remaining candidate.
 */
export function pairRelocations(
  removed: readonly RelocationCandidate[],
  added: readonly RelocationCandidate[],
): RelocationPair[] {
  const claimedOld = new Set<string>();
  const claimedNew = new Set<string>();
  const pairs: RelocationPair[] = [];

  const pass = (requireSameRoute: boolean): void => {
    for (const old of removed) {
      const key = sameName(old.name);
      if (!key || claimedOld.has(old.fp)) continue;
      const candidate = added.find((cand) =>
        !claimedNew.has(cand.fp) &&
        cand.fp !== old.fp &&
        sameName(cand.name) === key &&
        (!requireSameRoute || sameRoute(cand.route) === sameRoute(old.route)),
      );
      if (!candidate) continue;
      claimedOld.add(old.fp);
      claimedNew.add(candidate.fp);
      pairs.push({
        oldFp: old.fp,
        newFp: candidate.fp,
        routeChanged: sameRoute(candidate.route) !== sameRoute(old.route),
      });
    }
  };

  pass(true);
  pass(false);
  return pairs;
}
