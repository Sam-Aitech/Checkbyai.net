import { beforeEach, describe, expect, it, vi } from "vitest";
import { cosCreditGrants, users } from "@shared/schema";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), expire: vi.fn() }));
vi.mock("../../db", () => ({ db: { transaction: mocks.transaction } }));
vi.mock("../../services/cosCreditValidity", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../services/cosCreditValidity")>(),
  expireCosCreditGrants: mocks.expire,
}));

import { UserRepository } from "../userRepository";

describe("admin credit adjustment transaction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("clears the old grant on reset and does not attach replacement credits to it", async () => {
    const wallet = { id: "user-1", credits: 50, singleCredits: 0 };
    const lots = [{ id: 1, credits_remaining: 50 }];
    const tx = {
      select: () => ({ from: () => ({ where: () => ({ for: async () => [{ ...wallet }] }) }) }),
      execute: async () => ({ rows: lots.filter((lot) => lot.credits_remaining > 0).map((lot) => ({ ...lot })) }),
      update: (table: unknown) => ({
        set: (values: Record<string, any>) => ({
          where: () => {
            if (table === users) Object.assign(wallet, values);
            if (table === cosCreditGrants) lots[0].credits_remaining = values.creditsRemaining;
            return Object.assign(Promise.resolve(), { returning: async () => [{ ...wallet }] });
          },
        }),
      }),
    };
    mocks.transaction.mockImplementation((fn) => fn(tx));
    const repository = new UserRepository();
    const reset = await repository.adjustCredits(wallet.id, "set", 0);
    expect(reset).toMatchObject({ previousCredits: 50, expiringCreditsAdjusted: 50 });
    expect(wallet.credits).toBe(0);
    expect(lots[0].credits_remaining).toBe(0);

    const replacement = await repository.adjustCredits(wallet.id, "add", 10);
    expect(replacement.user?.credits).toBe(10);
    expect(lots[0].credits_remaining).toBe(0);
    // When the original pack reaches its deadline, nothing from that pack
    // remains available for expiry to remove from the replacement balance.
    const expiredPackAmount = lots.reduce((sum, lot) => sum + lot.credits_remaining, 0);
    expect(wallet.credits - expiredPackAmount).toBe(10);
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.expire).toHaveBeenCalledTimes(2);
  });
});
