import { describe, expect, it } from "vitest";
import { directoryDateLabel, paginationWindow } from "../../client/src/lib/sponsorDirectory";

describe("directoryDateLabel", () => {
  it("formats an ISO date as day, short month, two-digit year (en-GB)", () => {
    expect(directoryDateLabel("2026-03-05T10:00:00.000Z")).toBe("5 Mar 26");
  });
  it("shows a dash for a missing date", () => {
    expect(directoryDateLabel(null)).toBe("—");
    expect(directoryDateLabel("")).toBe("—");
  });
  it("shows a dash for a malformed date instead of throwing a RangeError", () => {
    expect(() => directoryDateLabel("not-a-date")).not.toThrow();
    expect(directoryDateLabel("not-a-date")).toBe("—");
  });
});

describe("paginationWindow", () => {
  it("lists every page when there are 7 or fewer", () => {
    expect(paginationWindow(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("collapses the middle with ellipses on long ranges", () => {
    expect(paginationWindow(1, 20)).toEqual([1, 2, "…", 20]);
    expect(paginationWindow(10, 20)).toEqual([1, "…", 9, 10, 11, "…", 20]);
    expect(paginationWindow(20, 20)).toEqual([1, "…", 19, 20]);
  });
});
