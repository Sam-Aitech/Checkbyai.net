// sponsor_enrichment.scrape_status values actually written by the code:
//   'success'   - Companies House data stored (enrichmentWorker, companyEnricher)
//   'not_found' - lookup ran but found no company (companyEnricher)
//   'pending'   - column default, never read
// 'done' was never written. sponsorPages compared against it, so enrichment was
// silently dropped from every sponsor page. It is still accepted so any legacy
// row that does carry it keeps working.
export const USABLE_ENRICHMENT_STATUSES = ["success", "done"] as const;

export function isUsableEnrichmentStatus(status: string | null | undefined): boolean {
  return !!status && (USABLE_ENRICHMENT_STATUSES as readonly string[]).includes(status);
}
