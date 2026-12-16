import { describe, expect, it } from "vitest";
import { clientSearch, normaliseIndex, toSponsorSlug, type IndexEntry } from "../../client/src/lib/sponsorSearch";

const index: IndexEntry[] = [
  { id: 1, n: "Acme Care Ltd", c: "Leeds", r: "Health and Care", t: "A rating", s: "ACTIVE" },
  { id: 2, n: "Care First Group", c: null, r: null, t: "B rating", s: "ACTIVE" },
  { id: 3, n: "Zed Care Services", c: "York", r: null, t: null, s: "NEWLY_GRANTED" },
  { id: 4, n: "Unrelated Bakery", c: null, r: null, t: null, s: "ACTIVE" },
];

describe("toSponsorSlug", () => {
  it("lower-cases, strips punctuation and joins words with hyphens", () => {
    expect(toSponsorSlug("St. Mary's  Hospital & Co")).toBe("st-marys-hospital-co");
  });
  it("is empty for missing names and capped at 80 characters", () => {
    expect(toSponsorSlug(null)).toBe("");
    expect(toSponsorSlug("a ".repeat(100)).length).toBeLessThanOrEqual(80);
  });
});

describe("normaliseIndex", () => {
  it("accepts a bare array or the API envelope", () => {
    expect(normaliseIndex(index)).toHaveLength(4);
    expect(normaliseIndex({ success: true, data: index })).toHaveLength(4);
  });
  it("returns an empty list for anything else instead of letting a loop throw", () => {
    expect(normaliseIndex({ success: true, data: {} })).toEqual([]);
    expect(normaliseIndex(null)).toEqual([]);
    expect(normaliseIndex("nope")).toEqual([]);
  });
});

describe("clientSearch", () => {
  it("ranks names that start with the query above names that merely contain it", () => {
    const names = clientSearch(index, "care").map((r) => r.organisationName);
    expect(names).toEqual(["Care First Group", "Acme Care Ltd", "Zed Care Services"]);
  });
  it("is case-insensitive and honours the limit", () => {
    expect(clientSearch(index, "CARE", 2)).toHaveLength(2);
  });
  it("flags newly granted sponsors and keeps the detail fields", () => {
    const zed = clientSearch(index, "zed")[0];
    expect(zed).toMatchObject({ id: 3, isNew: true, townCity: "York", status: "NEWLY_GRANTED" });
  });
  it("returns nothing for an empty index", () => {
    expect(clientSearch([], "care")).toEqual([]);
  });
});
