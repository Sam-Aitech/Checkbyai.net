import { describe, expect, it } from "vitest";
import { formatRunDate } from "../../client/src/lib/registerDates";

const NOW = new Date("2026-11-11T09:00:00Z");

describe("formatRunDate", () => {
  it.each([
    ["2026-11-11", "Today"],
    ["2026-11-10", "Yesterday"],
    ["2026-11-08", "3 days ago"],
    ["2026-11-04", "7 days ago"],
  ])("%s reads as %s", (iso, expected) => {
    expect(formatRunDate(iso, NOW)).toBe(expected);
  });

  it("shows the real date once it is more than a week old, never 'Today'", () => {
    expect(formatRunDate("2026-10-12", NOW)).toBe("12 Oct 2026");
    expect(formatRunDate("2026-10-12T00:30:00Z", NOW)).toBe("12 Oct 2026");
  });

  it("does not claim freshness when there is no date", () => {
    expect(formatRunDate(null, NOW)).toBe("Not yet checked");
    expect(formatRunDate("not a date", NOW)).toBe("Not yet checked");
  });

  it("treats a future date as today rather than a negative age", () => {
    expect(formatRunDate("2026-11-12", NOW)).toBe("Today");
  });
});
