import { describe, expect, it } from "vitest";
import { COS_DAILY_ENDED_STATUSES, isCosDailyStatusEntitled } from "@shared/cosDailyStatus";

describe("isCosDailyStatusEntitled", () => {
  it.each(["active", "trialing", "past_due", "incomplete"])("keeps credits while Stripe status is %s", (status) => {
    expect(isCosDailyStatusEntitled(status)).toBe(true);
  });

  it.each(["canceled", "cancelled", "unpaid", "incomplete_expired", "paused", " Canceled "])(
    "stops credits when Stripe status is %s",
    (status) => {
      expect(isCosDailyStatusEntitled(status)).toBe(false);
    },
  );

  it("treats a missing status as entitled so legacy rows keep working", () => {
    expect(isCosDailyStatusEntitled(null)).toBe(true);
    expect(isCosDailyStatusEntitled(undefined)).toBe(true);
    expect(isCosDailyStatusEntitled("")).toBe(true);
  });

  it("exports the same list the SQL filters use", () => {
    for (const status of COS_DAILY_ENDED_STATUSES) expect(isCosDailyStatusEntitled(status)).toBe(false);
  });
});
