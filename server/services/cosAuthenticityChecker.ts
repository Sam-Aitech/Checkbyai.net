import type { PDFMetadata } from './pdfAnalyzer';
import type { COSCheckResult, COSCheck, COSForensic } from '../../shared/mis-types';
import { logger } from '../utils/logger';

/**
 * Certificate of Sponsorship (CoS) Authenticity & Integrity Checker
 * =================================================================
 * Public Open-Source Distribution + Remote Private Engine Adapter
 *
 * Architecture:
 *  - In production deployments where `FORENSIC_ENGINE_URL` is configured,
 *    `checkAsync()` delegates document screening to the private forensic
 *    microservice (`Authorization: Bearer <FORENSIC_ENGINE_API_KEY>`).
 *    Proprietary anti-fraud profile rules are maintained out-of-tree so
 *    publishing this repository does not provide an evasion blueprint.
 *  - When `FORENSIC_ENGINE_URL` is unset (local development, CI, and
 *    self-hosted open-source installs), `check()` executes the built-in
 *    8-check vendor-neutral PDF & XMP structural integrity baseline:
 *      Check 1 (Format)            — %PDF- magic header present
 *      Check 2 (PdfVersion)        — Valid PDF specification version (1.0–2.0)
 *      Check 3 (TextLayer)         — Extractable text layer present (non-raster)
 *      Check 4 (Producer)          — Producer present and not a consumer editor
 *      Check 5 (CreationDate)      — Parseable Info CreationDate timestamp
 *      Check 6 (XmpPresence)       — Embedded XMP metadata packet (application/pdf)
 *      Check 7 (InfoXmpDateMatch)  — XMP CreateDate matches Info CreationDate
 *      Check 8 (MetadataChronology)— XMP MetadataDate coherent with CreateDate
 */

const CONSUMER_PDF_EDITORS = [
  'ilovepdf',
  'smallpdf',
  'sejda',
  'pdfescape',
  'canva',
  'photoshop',
  'illustrator',
  'foxit phantompdf',
  'nitro pro',
  'pdf24',
] as const;

const VALID_PDF_VERSION = /^(?:1\.[0-7]|2\.0)$/;

/**
 * Parse a PDF date (`D:YYYYMMDDHHmmss` + optional `Z`/`+HH'mm'`/`-HH'mm'`)
 * or ISO-8601 string to epoch millis. Missing tz suffix = UTC. Null when unparseable.
 */
export function parseDocInstant(dateStr: unknown): number | null {
  if (typeof dateStr !== 'string') return null;
  const s = dateStr.trim();
  const pdf = s.match(
    /^D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(Z|[+-]\d{2}'?\d{2}'?)?$/,
  );
  if (pdf) {
    const [, Y, Mo, D, h, mi, sec, tz] = pdf;
    let suffix = 'Z';
    if (tz && tz !== 'Z') {
      const m = tz.match(/^([+-])(\d{2})'?(\d{2})'?$/);
      if (!m) return null;
      suffix = `${m[1]}${m[2]}:${m[3]}`;
    }
    const ms = Date.parse(`${Y}-${Mo}-${D}T${h}:${mi}:${sec}${suffix}`);
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

/** Whole-second instant equality. */
function sameInstant(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && Math.floor(a / 1000) === Math.floor(b / 1000);
}

function isConsumerEditor(value: string | null | undefined): boolean {
  if (!value) return false;
  const lower = value.toLowerCase();
  return CONSUMER_PDF_EDITORS.some((editor) => lower.includes(editor));
}

export class COSAuthenticityChecker {
  /**
   * Synchronous open-source PDF & XMP structural integrity baseline.
   */
  check(pdfBinary: string, metadata: PDFMetadata): COSCheckResult {
    const rows: COSCheck[] = [];
    const fail = (id: string, name: string, detail: string): void => {
      rows.push({ checkId: id, name, passed: false, detail });
    };
    const pass = (id: string, name: string, detail: string): void => {
      rows.push({ checkId: id, name, passed: true, detail });
    };

    const parsedXmp: Record<string, string> = metadata.parsedXmp ?? {};
    const hasRealXmp = !!metadata.rawXmpData;

    // Check 1: PDF magic header
    const magicOk = pdfBinary.replace(/^\uFEFF/, '').trimStart().startsWith('%PDF-');
    if (magicOk) pass('check-01', 'Check 1 (Format)', 'Format: application/pdf (%PDF- header verified)');
    else fail('check-01', 'Check 1 (Format)', 'Missing %PDF- magic header');

    // Check 2: PDF version specification
    const headerVersion = (metadata.pdfVersionHeader ?? metadata.pdfVersion ?? '').trim();
    if (VALID_PDF_VERSION.test(headerVersion)) {
      pass('check-02', 'Check 2 (PdfVersion)', `PDF specification version ${headerVersion}`);
    } else {
      fail('check-02', 'Check 2 (PdfVersion)', `Invalid or missing PDF version: ${headerVersion || 'absent'}`);
    }

    // Check 3: Extractable text layer
    const words = metadata.wordCount ?? 0;
    const chars = metadata.characterCount ?? 0;
    if (words > 0 || chars > 0) {
      pass('check-03', 'Check 3 (TextLayer)', `Extractable text present (${words} words, ${chars} chars)`);
    } else {
      fail('check-03', 'Check 3 (TextLayer)', 'No extractable text — flattened raster or empty document');
    }

    // Check 4: Producer integrity (reject missing producer or known consumer PDF editors)
    const producer = (metadata.producer ?? '').trim();
    const xmpProducer = (parsedXmp['pdf:Producer'] ?? '').trim();
    if (!producer) {
      fail('check-04', 'Check 4 (Producer)', 'Missing PDF Producer metadata');
    } else if (isConsumerEditor(producer) || isConsumerEditor(metadata.creator) || isConsumerEditor(xmpProducer)) {
      fail('check-04', 'Check 4 (Producer)', `Consumer PDF editing tool detected (${producer})`);
    } else if (hasRealXmp && xmpProducer && xmpProducer !== producer) {
      fail('check-04', 'Check 4 (Producer)', `Info Producer (${producer}) disagrees with XMP pdf:Producer (${xmpProducer})`);
    } else {
      pass('check-04', 'Check 4 (Producer)', `Producer: ${producer}`);
    }

    // Check 5: CreationDate timestamp validity
    const creationInstant = parseDocInstant(metadata.creationDate);
    if (creationInstant !== null) {
      pass('check-05', 'Check 5 (CreationDate)', `CreationDate: ${metadata.creationDate}`);
    } else {
      fail('check-05', 'Check 5 (CreationDate)', `Invalid or absent CreationDate: ${metadata.creationDate ?? 'absent'}`);
    }

    // Checks 6–8: Embedded XMP consistency & chronology
    if (!hasRealXmp) {
      fail('check-06', 'Check 6 (XmpPresence)', 'No embedded XMP metadata packet');
      fail('check-07', 'Check 7 (InfoXmpDateMatch)', 'No embedded XMP metadata packet');
      fail('check-08', 'Check 8 (MetadataChronology)', 'No embedded XMP metadata packet');
    } else {
      const dcFormat = (parsedXmp['dc:format'] ?? '').trim();
      if (dcFormat === 'application/pdf') {
        pass('check-06', 'Check 6 (XmpPresence)', 'Embedded XMP packet declares application/pdf');
      } else {
        fail('check-06', 'Check 6 (XmpPresence)', `Expected dc:format "application/pdf", found: ${dcFormat || 'absent'}`);
      }

      const xmpCreate = parseDocInstant(parsedXmp['xmp:CreateDate']);
      if (sameInstant(creationInstant, xmpCreate)) {
        pass('check-07', 'Check 7 (InfoXmpDateMatch)', 'XMP CreateDate matches Info CreationDate to the second');
      } else {
        fail(
          'check-07',
          'Check 7 (InfoXmpDateMatch)',
          `Mismatch: Info=${metadata.creationDate ?? 'absent'} XMP=${parsedXmp['xmp:CreateDate'] ?? 'absent'}`,
        );
      }

      const xmpMeta = parseDocInstant(parsedXmp['xmp:MetadataDate']);
      if (sameInstant(xmpCreate, xmpMeta)) {
        pass('check-08', 'Check 8 (MetadataChronology)', 'XMP MetadataDate matches XMP CreateDate');
      } else if (xmpCreate !== null && xmpMeta !== null && xmpMeta > xmpCreate) {
        fail('check-08', 'Check 8 (MetadataChronology)', 'MetadataDate later than CreateDate — post-issuance modification');
      } else if (xmpCreate !== null && xmpMeta !== null) {
        fail('check-08', 'Check 8 (MetadataChronology)', 'MetadataDate earlier than CreateDate — inverted chronology');
      } else {
        fail(
          'check-08',
          'Check 8 (MetadataChronology)',
          `Unparseable or absent XMP timestamps: CreateDate=${parsedXmp['xmp:CreateDate'] ?? 'absent'} MetadataDate=${parsedXmp['xmp:MetadataDate'] ?? 'absent'}`,
        );
      }
    }

    const failed = rows.filter((r) => !r.passed);
    const verdict = failed.length === 0 ? 'GENUINE' : 'EDITED';

    const infoXmpConsistency: COSForensic['infoXmpConsistency'] =
      !hasRealXmp
        ? 'XMP_ABSENT'
        : rows.some((r) => (r.checkId === 'check-07' || r.checkId === 'check-08') && !r.passed)
          ? 'MISMATCH'
          : 'MATCH';

    const forensic: COSForensic = {
      incrementalUpdates: countRevisionsAboveBaseline(pdfBinary),
      infoXmpConsistency,
      toolFingerprint: metadata.producer ?? 'Unknown',
      suspiciousIndicators: metadata.forensic?.suspiciousIndicators ?? [],
    };

    const xmpTags = {
      'dc:date': parsedXmp['dc:date'] ?? null,
      'dc:format': parsedXmp['dc:format'] ?? null,
      'dc:language': parsedXmp['dc:language'] ?? null,
      'pdf:PDFVersion': parsedXmp['pdf:PDFVersion'] ?? null,
      'pdf:Producer': parsedXmp['pdf:Producer'] ?? null,
      'xmp:CreateDate': parsedXmp['xmp:CreateDate'] ?? null,
      'xmp:CreatorTool': parsedXmp['xmp:CreatorTool'] ?? null,
      'xmp:MetadataDate': parsedXmp['xmp:MetadataDate'] ?? null,
    } as const;

    return {
      verdict,
      reason:
        verdict === 'GENUINE'
          ? null
          : `EDITED — ${failed.map((r) => r.checkId!.replace('check-0', 'Check ').replace('check-', 'Check ')).join(', ')}`,
      checks: rows,
      xmpTags,
      pdfProperties: {
        author: metadata.author ?? null,
        title: metadata.title ?? null,
        subject: metadata.subject ?? null,
        keywords: null,
        creationDate: metadata.creationDate ?? null,
        creator: metadata.creator ?? null,
        producer: metadata.producer ?? null,
        modDate: metadata.modificationDate ?? null,
      },
      docStats: {
        characters: metadata.characterCount ?? 0,
        words: metadata.wordCount ?? 0,
        pages: metadata.pages ?? 0,
        fileSizeBytes: metadata.fileSize ?? 0,
      },
      forensic,
    };
  }

  /**
   * Delegates screening to the private forensic microservice when
   * `FORENSIC_ENGINE_URL` is configured; otherwise falls back to the built-in
   * open-source structural integrity baseline (`this.check`).
   */
  async checkAsync(pdfBinary: string, metadata: PDFMetadata): Promise<COSCheckResult> {
    const engineUrl = process.env.FORENSIC_ENGINE_URL?.trim();
    if (!engineUrl) {
      return this.check(pdfBinary, metadata);
    }

    const apiKey = process.env.FORENSIC_ENGINE_API_KEY?.trim();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(`${engineUrl.replace(/\/$/, '')}/v1/cos-check`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          pdfHeader: pdfBinary.slice(0, 128),
          incrementalUpdates: countRevisionsAboveBaseline(pdfBinary),
          metadata,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Private forensic engine returned HTTP ${response.status}`);
      }

      const remoteResult = (await response.json()) as COSCheckResult;
      if (
        !remoteResult ||
        (remoteResult.verdict !== 'GENUINE' && remoteResult.verdict !== 'EDITED') ||
        !Array.isArray(remoteResult.checks)
      ) {
        throw new Error('Invalid COSCheckResult payload from private forensic engine');
      }
      return remoteResult;
    } catch (err) {
      logger.error({ err }, '[COSAuthenticityChecker] Remote forensic engine failed');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Helper compatible with both live `COSAuthenticityChecker` instances (which
 * expose `checkAsync`) and lightweight unit-test mocks that implement `check` only.
 */
export async function runCosAuthenticityCheck(
  checker: { check: (pdfBinary: string, metadata: PDFMetadata) => COSCheckResult; checkAsync?: (pdfBinary: string, metadata: PDFMetadata) => Promise<COSCheckResult> },
  pdfBinary: string,
  metadata: PDFMetadata,
): Promise<COSCheckResult> {
  if (typeof checker.checkAsync === 'function') {
    return checker.checkAsync(pdfBinary, metadata);
  }
  return checker.check(pdfBinary, metadata);
}

/** Baseline-adjusted revision count for informational display. */
function countRevisionsAboveBaseline(pdfBinary: string): number {
  const count = (pdfBinary.match(/startxref/g) ?? []).length;
  const linearized = /\/Linearized[\s/]/.test(pdfBinary.slice(0, 4096));
  return Math.max(0, count - (linearized ? 2 : 1));
}
