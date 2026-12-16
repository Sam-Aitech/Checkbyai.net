import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateFingerprint } from "../../server/utils/sponsorListFetcher";
import { resolveSponsorCsvColumns } from "../../server/utils/sponsorCsvColumns";

// The same fixture is asserted by backend/test_sponsor_etl_cron.py against the Python
// port. This side proves the fixture still matches the real TypeScript code, so the two
// writers of sponsor_canonical cannot drift apart without one of the suites failing.
interface Fixture {
  fingerprints: Array<{ description: string; name: string; city: string; route: string; fingerprint: string }>;
  columns: Array<{ header: string[]; expected: Record<string, number> }>;
}

const fixture: Fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, "../fixtures/sponsor-fingerprints.json"), "utf-8"),
);

describe("sponsor fingerprint fixture matches the TypeScript implementation", () => {
  it.each(fixture.fingerprints)("$description", ({ name, city, route, fingerprint }) => {
    expect(generateFingerprint(name, city, route)).toBe(fingerprint);
  });

  it("covers a name that normalises to nothing, an empty town and an empty route", () => {
    const keys = fixture.fingerprints.map((f) => f.fingerprint);
    expect(keys).toContain("|london|skilled worker");
    expect(keys.some((k) => k.startsWith("nhs foundation trust||"))).toBe(true);
    expect(keys.some((k) => k.endsWith("|"))).toBe(true);
  });
});

describe("sponsor CSV column fixture matches the TypeScript implementation", () => {
  it.each(fixture.columns.map((c) => [c.header.join(" | "), c] as const))("%s", (_label, { header, expected }) => {
    expect(resolveSponsorCsvColumns(header)).toEqual(expected);
  });

  it("includes both register layouts", () => {
    const routeIdxByLayout = fixture.columns.map((c) => c.expected.routeIdx);
    expect(routeIdxByLayout).toContain(4); // legacy "Route"
    expect(routeIdxByLayout).toContain(3); // current "Migrant Classification"
  });
});
