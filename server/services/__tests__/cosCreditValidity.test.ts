import { describe, expect, it, vi } from "vitest";
import { cosCreditGrants, users } from "@shared/schema";
import {
  COS_DAILY_CREDIT_ALLOWANCE,
  COS_DAILY_PLAN_VALIDITY_MS,
  COS_PACK_VALIDITY_MS,
  chargeWalletCredit,
  planAdminCreditBalanceAdjustment,
  nextUtcMidnight,
  utcUsageDate,
} from "../cosCreditValidity";

describe("CoS credit validity rules", () => {
  it("sets the agreed pack, daily allowance, and monthly validity", () => {
    expect(COS_PACK_VALIDITY_MS).toBe(24 * 60 * 60 * 1000);
    expect(COS_DAILY_CREDIT_ALLOWANCE).toBe(10);
    expect(COS_DAILY_PLAN_VALIDITY_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it("uses UTC dates and resets the daily bucket at the next UTC midnight", () => {
    const beforeMidnight = new Date("2026-10-14T23:59:59.000Z");
    expect(utcUsageDate(beforeMidnight)).toBe("2026-10-14");
    expect(nextUtcMidnight(beforeMidnight).toISOString()).toBe("2026-10-15T00:00:00.000Z");
    expect(utcUsageDate(nextUtcMidnight(beforeMidnight))).toBe("2026-10-15");
  });

  it("charges the selected pack lot without decrementing the older single-check balance", async () => {
    const updates: Array<{ table: unknown; values: Record<string, unknown> }> = [];
    const tx = {
      select: () => ({ from: () => ({ where: () => ({ for: async () => [{ id: "mixed-balance-user" }] }) }) }),
      execute: vi.fn().mockResolvedValue({ rows: [{ id: 77 }] }),
      update: vi.fn((table: unknown) => ({
        set: (values: Record<string, unknown>) => {
          updates.push({ table, values });
          return {
            where: () => ({
              returning: async () => [{ id: updates.length }],
            }),
          };
        },
      })),
    };

    await chargeWalletCredit(tx as any, {
      userId: "mixed-balance-user",
      spendSingle: false,
      now: new Date("2026-10-14T12:00:00.000Z"),
    });

    expect(updates).toHaveLength(2);
    expect(updates[0].table).toBe(users);
    expect(updates[0].values).not.toHaveProperty("singleCredits");
    expect(updates[1].table).toBe(cosCreditGrants);
    expect(updates[1].values).toHaveProperty("creditsRemaining");
  });

  it("refuses to spend a single-check credit if an unexpired pack lot exists", async () => {
    const tx = {
      select: () => ({ from: () => ({ where: () => ({ for: async () => [{ id: "mixed-balance-user" }] }) }) }),
      execute: vi.fn(),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => [],
          }),
        }),
      })),
    };

    await expect(chargeWalletCredit(tx as any, {
      userId: "mixed-balance-user",
      spendSingle: true,
      now: new Date("2026-10-14T12:00:00.000Z"),
    })).rejects.toThrow();
    expect(tx.execute).not.toHaveBeenCalled();
  });

  it("retires pack lots on a reset so later replacement credits survive expiry", () => {
    const reset = planAdminCreditBalanceAdjustment(50, 0, [{ id: 1, creditsRemaining: 50 }], "set", 0);
    expect(reset.creditsAfter).toBe(0);
    expect(reset.grantBalances[0].creditsRemaining).toBe(0);
    const replacement = planAdminCreditBalanceAdjustment(
      reset.creditsAfter, reset.singleCreditsAfter, reset.grantBalances, "add", 10,
    );
    const amountExpired = replacement.grantBalances.reduce((sum, lot) => sum + lot.creditsRemaining, 0);
    expect(replacement.creditsAfter - amountExpired).toBe(10);
  });

  it("keeps admin additions non-expiring while the original pack expires", () => {
    const plan = planAdminCreditBalanceAdjustment(50, 0, [{ id: 1, creditsRemaining: 50 }], "add", 10);
    expect(plan.creditsAfter).toBe(60);
    expect(plan.grantBalances[0].creditsRemaining).toBe(50);
    expect(plan.creditsAfter - plan.grantBalances[0].creditsRemaining).toBe(10);
  });

  it("deducts earliest-expiring lots before non-expiring and single credits", () => {
    const plan = planAdminCreditBalanceAdjustment(
      80, 10, [{ id: 1, creditsRemaining: 20 }, { id: 2, creditsRemaining: 30 }], "deduct", 25,
    );
    expect(plan.creditsAfter).toBe(55);
    expect(plan.grantBalances).toEqual([{ id: 1, creditsRemaining: 0 }, { id: 2, creditsRemaining: 25 }]);
    expect(plan.singleCreditsAfter).toBe(10);
    const empty = planAdminCreditBalanceAdjustment(80, 10, [{ id: 1, creditsRemaining: 50 }], "set", 5);
    expect(empty.grantBalances[0].creditsRemaining).toBe(0);
    expect(empty.singleCreditsAfter).toBe(5);
  });

  it("reconciles stale grant overhang before adding new non-expiring credits", () => {
    const plan = planAdminCreditBalanceAdjustment(0, 0, [{ id: 1, creditsRemaining: 50 }], "add", 10);
    expect(plan.grantBalances[0].creditsRemaining).toBe(0);
    expect(plan.creditsAfter).toBe(10);
  });
});
