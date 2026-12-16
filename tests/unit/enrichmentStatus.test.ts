import { describe, expect, it } from "vitest";
import { isUsableEnrichmentStatus } from "@shared/enrichmentStatus";

describe("isUsableEnrichmentStatus", () => {
  it("accepts 'success', the value the enrichment worker and enricher actually write", () => {
    expect(isUsableEnrichmentStatus("success")).toBe(true);
  });

  it("keeps accepting the legacy 'done' value", () => {
    expect(isUsableEnrichmentStatus("done")).toBe(true);
  });

  it.each(["pending", "not_found", "failed", "", null, undefined])("rejects %s", (status) => {
    expect(isUsableEnrichmentStatus(status as string | null | undefined)).toBe(false);
  });
});
