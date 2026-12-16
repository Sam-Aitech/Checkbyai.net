/**
 * Probe-family fingerprinting.
 *
 * Someone probing the verifier submits many slightly edited copies of one PDF and reads
 * pass/fail each time. A whole-file hash cannot link them: one changed byte gives an unrelated
 * hash. This module fingerprints the document BODY, meaning its ordinary content streams (page
 * content, fonts, images), and ignores everything a metadata edit touches: the XMP packet, the
 * Info dictionary, xref data and trailer ids. Copies that differ only in metadata therefore share
 * a `bodyKey`; copies with a few edited body streams still overlap heavily in `streamHashes`.
 *
 * Pure and deterministic: no I/O, no Date, no randomness. Linear-time string scanning only (no
 * regex backtracking on attacker-controlled input).
 */
import * as crypto from 'node:crypto';

/** Streams whose bytes change when metadata or file layout change, not when content does. */
const EXCLUDED_STREAM_TYPES = [
  '/Type /Metadata',
  '/Type/Metadata',
  '/Type /XRef',
  '/Type/XRef',
  '/Type /ObjStm',
  '/Type/ObjStm',
] as const;

/** Bound the work per upload; far above any real CoS PDF. */
export const MAX_BODY_STREAMS = 256;

/** Stored hashes are truncated: enough to compare sets, small enough to keep per user. */
export const STREAM_HASH_CHARS = 16;

export interface BodyFingerprint {
  /** Hash of the sorted set of body stream hashes. Empty string when the file has no body streams. */
  bodyKey: string;
  /** Truncated, de-duplicated, sorted body stream hashes. */
  streamHashes: string[];
}

/** Locale-independent ordering, so the same body yields the same key on every host. */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(Buffer.from(data, 'binary')).digest('hex');
}

/** Drop one trailing EOL (LF, CRLF or CR) that PDF writers put before `endstream`. */
function trimTrailingEol(data: string): string {
  if (data.endsWith('\r\n')) return data.slice(0, -2);
  if (data.endsWith('\n') || data.endsWith('\r')) return data.slice(0, -1);
  return data;
}

/**
 * @param binary the PDF as a 'binary' (latin1) string, the form the analyzer already uses.
 */
export function computeBodyFingerprint(binary: string): BodyFingerprint {
  const hashes = new Set<string>();
  let pos = 0;

  while (hashes.size < MAX_BODY_STREAMS) {
    const keyword = binary.indexOf('stream', pos);
    if (keyword === -1) break;
    // The tail of an `endstream` marker also contains "stream": skip it.
    if (keyword >= 3 && binary.startsWith('end', keyword - 3)) {
      pos = keyword + 6;
      continue;
    }

    let dataStart = keyword + 6;
    if (binary[dataStart] === '\r') dataStart++;
    if (binary[dataStart] === '\n') dataStart++;
    const end = binary.indexOf('endstream', dataStart);
    if (end === -1) break;

    const objStart = binary.lastIndexOf('obj', keyword);
    const dictionary = objStart === -1 ? '' : binary.slice(objStart, keyword);
    const excluded = EXCLUDED_STREAM_TYPES.some((marker) => dictionary.includes(marker));
    if (!excluded) {
      const data = trimTrailingEol(binary.slice(dataStart, end));
      if (data.length > 0) hashes.add(sha256Hex(data).slice(0, STREAM_HASH_CHARS));
    }
    pos = end + 'endstream'.length;
  }

  const streamHashes = [...hashes].sort(compareCodeUnits);
  const bodyKey = streamHashes.length === 0 ? '' : sha256Hex(streamHashes.join(',')).slice(0, 32);
  return { bodyKey, streamHashes };
}

/** Jaccard similarity of two stream-hash sets: |A and B| / |A or B|. Both empty gives 0. */
export function streamSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  let shared = 0;
  for (const h of new Set(b)) if (setA.has(h)) shared++;
  const union = setA.size + new Set(b).size - shared;
  return union === 0 ? 0 : shared / union;
}

/** Below this union size, stream overlap is too coarse to call two documents siblings. */
export const MIN_UNION_FOR_SIMILARITY = 4;
/** Overlap needed to call two bodies siblings when their `bodyKey`s differ. */
export const SIMILARITY_THRESHOLD = 0.75;

export type FamilyRelation = 'exact' | 'similar' | 'none';

/**
 * Relationship between two fingerprints. `exact` means identical body streams (a metadata-only
 * edit); `similar` means most body streams overlap (a small content edit).
 */
export function familyRelation(a: BodyFingerprint, b: BodyFingerprint): FamilyRelation {
  if (a.bodyKey !== '' && a.bodyKey === b.bodyKey) return 'exact';
  const union = new Set([...a.streamHashes, ...b.streamHashes]).size;
  if (union >= MIN_UNION_FOR_SIMILARITY && streamSimilarity(a.streamHashes, b.streamHashes) >= SIMILARITY_THRESHOLD) {
    return 'similar';
  }
  return 'none';
}
