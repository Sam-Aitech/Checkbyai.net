/**
 * Contract & baseline tests for the open-source COSAuthenticityChecker and
 * its remote private microservice adapter (`FORENSIC_ENGINE_URL`).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  FIXTURE_ISO_DATE,
  FIXTURE_PRODUCER,
  XMP_PLAIN,
  XMP_WITH_CONTAINERS,
  genuinePdfBinary,
} from './fixtures/cosFixtures';

const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-baseline-'));
process.env.UPLOADS_DIR = uploadsDir;

let PDFAnalyzer: typeof import('../pdfAnalyzer').PDFAnalyzer;
let checkerModule: typeof import('../cosAuthenticityChecker');

beforeAll(async () => {
  ({ PDFAnalyzer } = await import('../pdfAnalyzer'));
  checkerModule = await import('../cosAuthenticityChecker');
});

afterEach(() => {
  delete process.env.FORENSIC_ENGINE_URL;
  delete process.env.FORENSIC_ENGINE_API_KEY;
  vi.restoreAllMocks();
});

afterAll(() => {
  fs.rmSync(uploadsDir, { recursive: true, force: true });
});

async function checkDocument(binary: string, filename = 'doc.pdf') {
  const filePath = path.join(uploadsDir, filename);
  fs.writeFileSync(filePath, Buffer.from(binary, 'binary'));
  const metadata = await new PDFAnalyzer().extractMetadata(filePath);
  const checker = new checkerModule.COSAuthenticityChecker();
  return { metadata, result: checker.check(binary, metadata) };
}

describe('COSAuthenticityChecker — open-source baseline', () => {
  it('passes a coherent PDF with RDF-container or plain XMP', async () => {
    const { result: containerRes } = await checkDocument(genuinePdfBinary(XMP_WITH_CONTAINERS), 'containers.pdf');
    expect(containerRes.verdict).toBe('GENUINE');
    expect(containerRes.reason).toBeNull();
    expect(containerRes.checks.every((c) => c.passed)).toBe(true);

    const { result: plainRes } = await checkDocument(genuinePdfBinary(XMP_PLAIN), 'plain.pdf');
    expect(plainRes.verdict).toBe('GENUINE');
  });

  it('flags consumer PDF editing tools', async () => {
    const tampered = genuinePdfBinary().split(FIXTURE_PRODUCER).join('iLovePDF');
    const { result } = await checkDocument(tampered, 'ilovepdf.pdf');
    expect(result.verdict).toBe('EDITED');
    expect(result.checks.find((c) => c.checkId === 'check-04')?.passed).toBe(false);
  });

  it('compares Info CreationDate and XMP CreateDate as timezone-aware instants', () => {
    const bst = checkerModule.parseDocInstant("D:20250708225956+01'00'");
    const utc = checkerModule.parseDocInstant('2025-07-08T21:59:56Z');
    expect(bst).not.toBeNull();
    expect(bst).toBe(utc);
  });

  it('flags post-issuance MetadataDate divergence', async () => {
    const tampered = genuinePdfBinary().replace(
      `<xmp:MetadataDate>${FIXTURE_ISO_DATE}</xmp:MetadataDate>`,
      `<xmp:MetadataDate>2025-07-09T00:00:00Z</xmp:MetadataDate>`,
    );
    const { result } = await checkDocument(tampered, 'post-edit.pdf');
    expect(result.verdict).toBe('EDITED');
    expect(result.checks.find((c) => c.checkId === 'check-08')?.passed).toBe(false);
    expect(result.forensic.infoXmpConsistency).toBe('MISMATCH');
  });

  it('flags stripped XMP packet', async () => {
    const stripped = genuinePdfBinary('');
    const { result } = await checkDocument(stripped, 'no-xmp.pdf');
    expect(result.verdict).toBe('EDITED');
    expect(result.forensic.infoXmpConsistency).toBe('XMP_ABSENT');
  });
});

describe('COSAuthenticityChecker — remote private forensic engine adapter', () => {
  it('delegates to FORENSIC_ENGINE_URL with Bearer auth when configured', async () => {
    process.env.FORENSIC_ENGINE_URL = 'https://forensic.internal.example';
    process.env.FORENSIC_ENGINE_API_KEY = 'unit-test-token';

    const remotePayload = {
      verdict: 'EDITED' as const,
      reason: 'EDITED — Remote profile check',
      checks: [{ checkId: 'remote-01', name: 'Remote Profile', passed: false, detail: 'Mismatch' }],
      xmpTags: {
        'dc:date': null,
        'dc:format': null,
        'dc:language': null,
        'pdf:PDFVersion': null,
        'pdf:Producer': null,
        'xmp:CreateDate': null,
        'xmp:CreatorTool': null,
        'xmp:MetadataDate': null,
      },
      pdfProperties: {
        author: null,
        title: null,
        subject: null,
        keywords: null,
        creationDate: null,
        creator: null,
        producer: null,
        modDate: null,
      },
      docStats: { characters: 0, words: 0, pages: 1, fileSizeBytes: 100 },
      forensic: {
        incrementalUpdates: 0,
        infoXmpConsistency: 'MATCH' as const,
        toolFingerprint: 'Unknown',
        suspiciousIndicators: [],
      },
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify(remotePayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const checker = new checkerModule.COSAuthenticityChecker();
    const out = await checkerModule.runCosAuthenticityCheck(checker, '%PDF-1.4\n', {} as any);
    expect(out.verdict).toBe('EDITED');
    expect(out.reason).toBe('EDITED — Remote profile check');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://forensic.internal.example/v1/cos-check',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer unit-test-token' }),
      }),
    );
  });
});
