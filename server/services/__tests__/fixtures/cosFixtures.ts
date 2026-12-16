/**
 * Synthetic PDF test fixtures for structural & XMP metadata verification tests.
 *
 * Uses a neutral synthetic generator profile so test fixtures exercise RDF
 * containers, linearized startxref headers, and incremental revisions without
 * coupling to or disclosing any agency-specific generator profile.
 */

export const FIXTURE_PRODUCER = 'Reference PDF Generator 1.0';
export const FIXTURE_ISO_DATE = '2025-07-08T21:59:56Z';
export const FIXTURE_PDF_DATE = 'D:20250708215956Z';

/** XMP packet with Dublin Core values inside RDF containers (rdf:Seq / rdf:Bag). */
export const XMP_WITH_CONTAINERS = `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
   <dc:date><rdf:Seq><rdf:li>${FIXTURE_ISO_DATE}</rdf:li></rdf:Seq></dc:date>
   <dc:format>application/pdf</dc:format>
   <dc:language><rdf:Bag><rdf:li>en-GB</rdf:li></rdf:Bag></dc:language>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
   <pdf:PDFVersion>1.4</pdf:PDFVersion>
   <pdf:Producer>${FIXTURE_PRODUCER}</pdf:Producer>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
   <xmp:CreateDate>${FIXTURE_ISO_DATE}</xmp:CreateDate>
   <xmp:CreatorTool>${FIXTURE_PRODUCER}</xmp:CreatorTool>
   <xmp:MetadataDate>${FIXTURE_ISO_DATE}</xmp:MetadataDate>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

/** Same packet with DC values as bare text nodes. */
export const XMP_PLAIN = XMP_WITH_CONTAINERS
  .replace(
    `<dc:date><rdf:Seq><rdf:li>${FIXTURE_ISO_DATE}</rdf:li></rdf:Seq></dc:date>`,
    `<dc:date>${FIXTURE_ISO_DATE}</dc:date>`,
  )
  .replace(
    `<dc:language><rdf:Bag><rdf:li>en-GB</rdf:li></rdf:Bag></dc:language>`,
    `<dc:language>en-GB</dc:language>`,
  );

const TEXT_LINE =
  'Sample sponsorship record reference employer licence verification test fixture entry';

function textStream(lineCount: number, startIndex: number): string {
  let ops = 'BT /F1 12 Tf 50 700 Td\n';
  for (let i = 0; i < lineCount; i++) {
    const n = String(startIndex + i).padStart(4, '0');
    ops += `(${TEXT_LINE} ${n}) Tj T*\n`;
  }
  ops += 'ET';
  const body = ops;
  return `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
}

const INFO_DICT =
  `1 0 obj\n<< /Producer (${FIXTURE_PRODUCER}) /Creator (${FIXTURE_PRODUCER}) ` +
  `/CreationDate (${FIXTURE_PDF_DATE}) /ModDate (${FIXTURE_PDF_DATE}) /Title (Sample Verification Document) >>\nendobj`;

const PAGES =
  `2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n` +
  `3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n` +
  `4 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n` +
  `5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n` +
  `6 0 obj\n${textStream(18, 1)}\nendobj\n` +
  `7 0 obj\n${textStream(18, 19)}\nendobj`;

/** A single-revision PDF: exactly one startxref. */
export const genuinePdfBinary = (xmp: string = XMP_WITH_CONTAINERS): string =>
  `%PDF-1.4\n${INFO_DICT}\n${PAGES}\n${xmp}\ntrailer\n<< /Root 2 0 R >>\nstartxref\n84100\n%%EOF\n`;

/** A linearized ("fast web view") PDF: two startxref tokens on baseline. */
export const linearizedPdfBinary = (xmp: string = XMP_WITH_CONTAINERS): string =>
  `%PDF-1.4\n<< /Linearized 1 /L 84210 /O 4 /E 12000 /N 2 /T 84000 >>\n` +
  `startxref\n0\n%%EOF\n${INFO_DICT}\n${PAGES}\n${xmp}\ntrailer\n<< /Root 2 0 R >>\nstartxref\n84100\n%%EOF\n`;

/** A genuinely re-saved PDF: a true incremental update appended after %%EOF. */
export const incrementallyUpdatedPdfBinary = (): string =>
  `${genuinePdfBinary()}8 0 obj\n<< /Changed true >>\nendobj\ntrailer\n<< /Prev 84100 >>\nstartxref\n90500\n%%EOF\n`;
