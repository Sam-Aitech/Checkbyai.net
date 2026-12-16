import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const scrapeMock = vi.hoisted(() => vi.fn());

// Firecrawl was removed. This mock exists only to prove discovery never reaches it,
// even if a stale FIRECRAWL_API_KEY is still set in an environment.
vi.mock("@mendable/firecrawl-js", () => ({
  default: class {
    scrape = scrapeMock;
  },
}));

import { discoverCsvUrl } from "../sponsorListFetcher";

const CSV = "https://assets.publishing.service.gov.uk/media/x/2026-12-11_Worker_and_Temporary_Worker.csv";

describe("discoverCsvUrl", () => {
  const originalKey = process.env.FIRECRAWL_API_KEY;
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    process.env.FIRECRAWL_API_KEY = "stale-key";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalKey === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = originalKey;
  });

  it("reads the CSV link from the gov.uk page and never calls Firecrawl, even with a key set", async () => {
    fetchMock.mockResolvedValue(
      new Response(`<html><body><a href="${CSV}">Download the register</a></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    );

    const url = await discoverCsvUrl();

    expect(url).toBe(CSV);
    expect(scrapeMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("gov.uk");
  });
});
