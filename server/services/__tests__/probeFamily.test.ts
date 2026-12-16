/**
 * Probe-family fingerprint tests.
 */
import { describe, it, expect } from 'vitest';
import * as crypto from 'node:crypto';
import { genuinePdfBinary, linearizedPdfBinary, FIXTURE_PRODUCER, FIXTURE_ISO_DATE } from './fixtures/cosFixtures';
import {
  MAX_BODY_STREAMS,
  computeBodyFingerprint,
  familyRelation,
  streamSimilarity,
} from '../probeFamily';

const wholeFileHash = (binary: string): string =>
  crypto.createHash('sha256').update(Buffer.from(binary, 'binary')).digest('hex');

/** A minimal PDF whose body is `contents.length` streams, one per string. */
function pdfWithStreams(contents: readonly string[]): string {
  const objects = contents
    .map((c, i) => `${i + 10} 0 obj\n<< /Length ${c.length} >>\nstream\n${c}\nendstream\nendobj\n`)
    .join('');
  return `%PDF-1.4\n${objects}trailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`;
}

describe('computeBodyFingerprint', () => {
  it('is deterministic and independent of stream order', () => {
    const a = computeBodyFingerprint(pdfWithStreams(['alpha', 'bravo', 'charlie']));
    expect(computeBodyFingerprint(pdfWithStreams(['alpha', 'bravo', 'charlie']))).toEqual(a);
    expect(computeBodyFingerprint(pdfWithStreams(['charlie', 'alpha', 'bravo'])).bodyKey).toBe(a.bodyKey);
  });

  it('returns an empty key for input with no streams, including garbage', () => {
    expect(computeBodyFingerprint('not a pdf at all')).toEqual({ bodyKey: '', streamHashes: [] });
    expect(computeBodyFingerprint('')).toEqual({ bodyKey: '', streamHashes: [] });
  });

  it('does not mistake the "stream" inside "endstream" for a stream start', () => {
    const fp = computeBodyFingerprint(pdfWithStreams(['only-one']));
    expect(fp.streamHashes).toHaveLength(1);
  });

  it('ignores metadata, xref and object streams', () => {
    const body = '1 0 obj\n<< /Length 4 >>\nstream\nbody\nendstream\nendobj\n';
    const metadata = (xmp: string): string =>
      `2 0 obj\n<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>\nstream\n${xmp}\nendstream\nendobj\n`;
    const a = computeBodyFingerprint(`%PDF-1.4\n${body}${metadata('<x:xmpmeta a/>')}`);
    const b = computeBodyFingerprint(`%PDF-1.4\n${body}${metadata('<x:xmpmeta completely different/>')}`);
    expect(a.bodyKey).not.toBe('');
    expect(a.bodyKey).toBe(b.bodyKey);
    const xref = '3 0 obj\n<< /Type /XRef /Length 3 >>\nstream\nabc\nendstream\nendobj\n';
    expect(computeBodyFingerprint(`%PDF-1.4\n${body}${xref}`).bodyKey).toBe(a.bodyKey);
  });

  it('bounds the work per upload', () => {
    const many = Array.from({ length: MAX_BODY_STREAMS + 50 }, (_, i) => `stream-content-${i}`);
    expect(computeBodyFingerprint(pdfWithStreams(many)).streamHashes).toHaveLength(MAX_BODY_STREAMS);
  });
});

describe('metadata-only edits keep the same body family', () => {
  for (const [label, seed] of [['plain', genuinePdfBinary()], ['linearized', linearizedPdfBinary()]] as const) {
    const base = computeBodyFingerprint(seed);

    it(`${label} seed has a body to fingerprint`, () => {
      expect(base.bodyKey).not.toBe('');
    });

    it(`${label}: producer and XMP edits remain exact-family siblings with distinct whole-file hashes`, () => {
      const producerEdited = seed.split(FIXTURE_PRODUCER).join('iLovePDF');
      const dateEdited = seed.replace(FIXTURE_ISO_DATE, '2025-08-01T00:00:00Z');
      for (const variant of [producerEdited, dateEdited]) {
        expect(wholeFileHash(variant)).not.toBe(wholeFileHash(seed));
        expect(familyRelation(base, computeBodyFingerprint(variant))).toBe('exact');
      }
    });

    it(`${label}: replacing the entire body is NOT a sibling`, () => {
      const rebuilt = pdfWithStreams(['completely-rebuilt-raster-page-1', 'completely-rebuilt-raster-page-2']);
      expect(familyRelation(base, computeBodyFingerprint(rebuilt))).toBe('none');
    });
  }
});

describe('similarity', () => {
  const common = Array.from({ length: 8 }, (_, i) => `shared-body-stream-${i}`);

  it('treats a small content edit in a larger body as similar', () => {
    const original = computeBodyFingerprint(pdfWithStreams(common));
    const edited = computeBodyFingerprint(pdfWithStreams([...common.slice(0, 7), 'edited-content']));
    expect(original.bodyKey).not.toBe(edited.bodyKey);
    expect(familyRelation(original, edited)).toBe('similar');
  });

  it('does not link unrelated documents that share only boilerplate (font and logo)', () => {
    const docA = computeBodyFingerprint(pdfWithStreams(['font-program', 'logo-image', 'content-of-doc-A']));
    const docB = computeBodyFingerprint(pdfWithStreams(['font-program', 'logo-image', 'content-of-doc-B']));
    expect(streamSimilarity(docA.streamHashes, docB.streamHashes)).toBeLessThan(0.75);
    expect(familyRelation(docA, docB)).toBe('none');
  });

  it('refuses to call tiny bodies similar however much they overlap', () => {
    const a = computeBodyFingerprint(pdfWithStreams(['s1', 's2']));
    const b = computeBodyFingerprint(pdfWithStreams(['s1', 's2', 's3']));
    expect(familyRelation(a, b)).toBe('none');
  });

  it('streamSimilarity is symmetric and zero for empty input', () => {
    expect(streamSimilarity(['a', 'b'], ['b', 'c'])).toBeCloseTo(1 / 3);
    expect(streamSimilarity(['b', 'c'], ['a', 'b'])).toBeCloseTo(1 / 3);
    expect(streamSimilarity([], ['a'])).toBe(0);
    expect(streamSimilarity([], [])).toBe(0);
  });
});
