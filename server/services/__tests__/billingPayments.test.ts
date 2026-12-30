import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
const state = vi.hoisted(() => ({
  claims: new Set<string>(), balances: new Map<string, number>(),
  inserts: [] as { table: string; values: any }[],
}));
vi.mock("../../db", () => {
  const executor: any = {
    execute: vi.fn(async () => ({ rows: [] })),
    select: () => ({ from: () => ({ where: () => {
      const rows = [{ id: "buyer", email: "buyer@example.test", isVerified: true, deletedAt: null,
        isRestricted: false, status: "free", subscriptionStatus: "free" }];
      return { for: async () => rows, limit: async () => rows, then: (resolve: any) => Promise.resolve(rows).then(resolve) };
    } }) }),
    insert: (table: any) => ({ values: (values: any) => {
      const name = table[Symbol.for("drizzle:Name")];
      if (name !== "processed_checkouts") { state.inserts.push({ table: name, values }); return Promise.resolve([]); }
      return { onConflictDoNothing: () => ({ returning: async () => {
        if (state.claims.has(values.sessionId)) return [];
        state.claims.add(values.sessionId); return [{ sessionId: values.sessionId }];
      } }) };
    } }),
  };
  executor.transaction = async (work: any) => {
    const claims = new Set(state.claims), balances = new Map(state.balances), inserts = [...state.inserts];
    try { return await work(executor); }
    catch (err) { state.claims = claims; state.balances = balances; state.inserts = inserts; throw err; }
  };
  return { db: executor };
});
vi.mock("../../utils/emailTransport", () => ({ isEmailConfigured: async () => false }));
import { BillingPayments, markPaymentNotificationStatus, validatePurchasedPackage } from "../billingPayments";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../../db";
import { getInvoiceSubscriptionId, getSubscriptionPlanTier, resolveStatusAfterPaidInvoice, selectStripePublishableKey } from "../checkoutFulfillment";
import { getCachedUser, invalidateUserCache } from "../../utils/userCache";
import type { User } from "@shared/schema";

function fixture() {
  const stripe: any = {
    checkout: { sessions: { listLineItems: vi.fn(async () => ({
      has_more: false, data: [{ quantity: 1, price: { metadata: { packageType: "cos_check_single" }, product: "prod" } }],
    })) } },
    paymentIntents: { retrieve: vi.fn(async () => ({ status: "succeeded", latest_charge: { amount_refunded: 0, disputed: false } })) },
    subscriptions: { retrieve: vi.fn(async () => ({ status: "active" })) },
  };
  const grant = vi.fn(async (_tx: any, userId: string, pkg: string) => {
    state.balances.set(userId, (state.balances.get(userId) ?? 0) + (pkg === "starter" ? 50 : 1));
  });
  const processor = new BillingPayments({ stripe, grant, verifyReference: () => null, notify: vi.fn(), afterGrant: async () => ({}) });
  vi.spyOn(processor, "dispatchNotifications").mockResolvedValue(undefined);
  const session: any = { id: "cs_live_sample", payment_status: "paid", payment_intent: "pi_sample", subscription: null,
    metadata: { userId: "buyer", packageType: "cos_check_single" }, amount_total: 499, currency: "gbp", created: 1790000000 };
  return { processor, stripe, grant, session };
}
beforeEach(() => { state.claims.clear(); state.balances.clear(); state.inserts = []; invalidateUserCache(); });
describe("paid checkout synchronization", () => {
  it("grants once across webhook, verification and admin recovery replays", async () => {
    const { processor, session, grant } = fixture();
    expect((await processor.process(session)).granted).toBe(true);
    expect((await processor.process(session, false, "checkout_verify", "buyer")).granted).toBe(false);
    expect((await processor.process(session, true, "admin")).granted).toBe(false);
    expect(grant).toHaveBeenCalledTimes(1);
    expect(state.balances.get("buyer")).toBe(1);
  });
  it("passes Stripe's captured charge timestamp through as the purchase time", async () => {
    const { processor, stripe, session, grant } = fixture();
    const paidAtSeconds = 1790000123;
    stripe.paymentIntents.retrieve.mockResolvedValue({
      status: "succeeded",
      latest_charge: { amount_refunded: 0, disputed: false, created: paidAtSeconds },
    });
    await processor.process(session);
    expect(grant).toHaveBeenCalledWith(
      expect.anything(),
      "buyer",
      "cos_check_single",
      null,
      null,
      session.id,
      new Date(session.created * 1000),
      new Date(paidAtSeconds * 1000),
    );
  });
  it("rolls back the financial claim when a grant fails", async () => {
    const { processor, session, grant } = fixture();
    grant.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(processor.process(session)).rejects.toThrow("database unavailable");
    expect(state.claims.size).toBe(0);
    expect((await processor.process(session)).granted).toBe(true);
  });
  it("invalidates a cached zero balance after the committed grant", async () => {
    const { processor, session } = fixture();
    const loader = vi.fn(async () => ({ id: "buyer", credits: state.balances.get("buyer") ?? 0 }) as User);
    expect(await getCachedUser("buyer", loader)).toMatchObject({ credits: 0 });
    await processor.process(session);
    expect(await getCachedUser("buyer", loader)).toMatchObject({ credits: 1 });
    expect(loader).toHaveBeenCalledTimes(2);
  });
  it("does not acknowledge transient lookup failures", async () => {
    const { processor, stripe, session, grant } = fixture();
    stripe.checkout.sessions.listLineItems.mockRejectedValue(new Error("Provider unavailable"));
    await expect(processor.process(session)).rejects.toThrow("Provider unavailable");
    expect(grant).not.toHaveBeenCalled();
  });
  it("rejects unpaid or other-account verification without a financial claim", async () => {
    const { processor, session } = fixture();
    await expect(processor.process({ ...session, payment_status: "unpaid" }, true, "admin")).rejects.toThrow("not paid");
    await expect(processor.process(session, false, "checkout_verify", "other")).rejects.toThrow("does not belong");
    expect(state.claims.size).toBe(0);
  });
  it.each([{ amount_refunded: 499, disputed: false }, { amount_refunded: 0, disputed: true }])("blocks refunds/disputes", async charge => {
    const { processor, stripe, session } = fixture();
    stripe.paymentIntents.retrieve.mockResolvedValue({ status: "succeeded", latest_charge: charge });
    await expect(processor.process(session)).rejects.toThrow("refunded, disputed");
    expect(state.claims.size).toBe(0);
  });
  it("does not reactivate cancelled subscriptions", async () => {
    const { processor, stripe, session } = fixture();
    stripe.subscriptions.retrieve.mockResolvedValue({ status: "canceled" });
    await expect(processor.process({ ...session, subscription: "sub_old" })).rejects.toThrow("no longer active");
  });
  it("blocks mismatched packages and tampered account references", async () => {
    const { processor, session } = fixture();
    await expect(processor.process({ ...session, metadata: { ...session.metadata, packageType: "unlimited" } }, true, "admin")).rejects.toThrow("does not match");
    await expect(processor.resolve({ ...session, client_reference_id: "tampered" })).rejects.toThrow("Invalid checkout");
  });
  it("keeps the new CoS daily subscription distinct from the legacy unlimited product", () => {
    expect(validatePurchasedPackage("cos_daily", "cos_daily")).toBe("cos_daily");
    expect(() => validatePurchasedPackage("unlimited", "cos_daily")).toThrow("does not match");
  });
  it("limits receipt-email identity fallback to administrator recovery", async () => {
    const { processor, session } = fixture();
    const unbound = { ...session, metadata: {}, customer: null, customer_details: { email: "buyer@example.test" } };
    await expect(processor.resolve(unbound)).rejects.toThrow("administrator recovery");
    expect((await processor.resolve(unbound, true)).binding.userId).toBe("buyer");
  });
  it("lets an administrator choose the owner of an unmatched payment, and records it", async () => {
    const { processor, session, grant } = fixture();
    const unbound = { ...session, metadata: {}, customer: null, customer_details: { email: "someone@else.test" } };
    await expect(processor.process(unbound, false, "admin")).rejects.toThrow("administrator recovery");
    expect(state.claims.size).toBe(0);
    expect((await processor.process(unbound, false, "admin", undefined, "buyer")).granted).toBe(true);
    expect(grant).toHaveBeenCalledTimes(1);
    expect(state.balances.get("buyer")).toBe(1);
    expect(state.inserts.find(x => x.table === "subscription_audit_log")?.values).toMatchObject({
      changedBy: "admin", metadata: expect.objectContaining({ adminLinked: true }),
    });
  });
  it("never lets an administrator override a live account named by the checkout", async () => {
    const { processor, session } = fixture();
    const resolved = await processor.resolve(session, true, "other");
    expect(resolved.binding.userId).toBe("buyer");
    expect(resolved.adminLinked).toBe(false);
  });
  it("still refuses tampered references and unmapped products when an owner is supplied", async () => {
    const { processor, stripe, session } = fixture();
    await expect(processor.resolve({ ...session, client_reference_id: "tampered" }, true, "buyer")).rejects.toThrow("Invalid checkout");
    stripe.checkout.sessions.listLineItems.mockResolvedValue({ has_more: false, data: [{ quantity: 1, price: { metadata: {}, product: "prod" } }] });
    await expect(processor.resolve({ ...session, metadata: {} }, true, "buyer")).rejects.toThrow("trusted package");
  });
  it("preserves the new trusted product-name mapping", async () => {
    const { processor, stripe, session } = fixture();
    stripe.checkout.sessions.listLineItems.mockResolvedValue({ has_more: false, data: [{
      quantity: 1, price: { metadata: {}, product: { name: "Starter Package", metadata: {} } },
    }] });
    await processor.process({ ...session, metadata: { userId: "buyer", packageType: "starter" } });
    expect(state.balances.get("buyer")).toBe(50);
  });
  it("binds a full human-review purchase to its paying owner atomically", async () => {
    const { processor, stripe, session } = fixture();
    stripe.checkout.sessions.listLineItems.mockResolvedValue({ has_more: false, data: [{
      quantity: 1, price: { metadata: { packageType: "master" }, product: "prod" },
    }] });
    await processor.process({ ...session, metadata: { userId: "buyer", packageType: "master" } });
    expect(state.inserts.find(x => x.table === "paid_submissions")?.values).toMatchObject({ userId: "buyer", paymentStatus: "paid" });
  });
});
describe("billing guards", () => {
  it("retains replay guards and uses the actual primary key", () => {
    const billing = readFileSync(new URL("../../routes/billing.ts", import.meta.url), "utf8");
    expect(billing).not.toContain("RETURNING id");
    expect(billing).not.toContain("delete(processedCheckouts)");
  });
  it("supports current and legacy Stripe invoice payloads", () => {
    expect(getInvoiceSubscriptionId({ parent: { subscription_details: { subscription: "sub_current" } } })).toBe("sub_current");
    expect(getInvoiceSubscriptionId({ subscription: { id: "sub_legacy" } })).toBe("sub_legacy");
  });
  it("restores the tier from the package type when a past_due user's invoice is paid", () => {
    expect(resolveStatusAfterPaidInvoice("past_due", "notification_pro")).toBe("pro");
    expect(resolveStatusAfterPaidInvoice("past_due", "alert_annual")).toBe("starter");
    expect(resolveStatusAfterPaidInvoice("past_due", "unlimited")).toBe("unlimited");
  });
  it("leaves past_due in place when the package type is unknown, and never changes other statuses", () => {
    expect(resolveStatusAfterPaidInvoice("past_due", undefined)).toBe("past_due");
    expect(resolveStatusAfterPaidInvoice("past_due", "starter")).toBe("past_due");
    expect(resolveStatusAfterPaidInvoice("pro", "notification_starter")).toBe("pro");
    expect(resolveStatusAfterPaidInvoice("free", "notification_pro")).toBe("free");
    expect(resolveStatusAfterPaidInvoice(null, "notification_pro")).toBeNull();
  });
  it("does not infer Alert Pass tiers from CoS credit packs or unknown subscriptions", () => {
    expect(getSubscriptionPlanTier("starter")).toBeNull();
    expect(getSubscriptionPlanTier(undefined)).toBeNull();
    expect(getSubscriptionPlanTier("notification_pro")).toBe("pro");
  });
  it("rejects unsupported products and mixed live/test browser keys", () => {
    expect(() => validatePurchasedPackage(null, "starter")).toThrow("trusted package");
    expect(() => selectStripePublishableKey("sk_live_example", ["pk_test_example"])).toThrow("does not match");
    expect(selectStripePublishableKey("sk_live_example", ["pk_live_example"])).toBe("pk_live_example");
  });
});

describe("billing_payments.notification_status", () => {
  it("regression: 'sent' is final, so a late failure cannot flip it and trigger a duplicate email", async () => {
    const execute = db.execute as unknown as ReturnType<typeof vi.fn>;
    execute.mockClear();
    await markPaymentNotificationStatus("cs_live_sample", "failed");
    const { sql: text, params } = new PgDialect().sqlToQuery(execute.mock.calls[0][0]);
    expect(text).toMatch(/notification_status!='sent'/);
    expect(params).toEqual(["failed", "cs_live_sample"]);
  });
});

describe("purchase confirmation retries", () => {
  it("registering the admin routes starts no polling timer", async () => {
    vi.useFakeTimers();
    try {
      const { processor } = fixture();
      const noop = vi.fn();
      processor.registerAdminRoutes({ get: noop, post: noop } as any);
      await vi.advanceTimersByTimeAsync(0);
      vi.mocked(db.execute).mockClear();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(db.execute).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("the sweep re-sends every unsent confirmation", async () => {
    const { processor } = fixture();
    vi.mocked(db.execute).mockResolvedValue({ rows: [{ session_id: "cs_1" }, { session_id: "cs_2" }] } as any);
    try {
      await processor.retryPendingNotifications();
      expect(vi.mocked(processor.dispatchNotifications).mock.calls.map((c) => c[0])).toEqual(["cs_1", "cs_2"]);
    } finally { vi.mocked(db.execute).mockResolvedValue({ rows: [] } as any); }
  });

  it("a failed confirmation is retried once a few minutes later", async () => {
    vi.useFakeTimers();
    try {
      const { processor } = fixture();
      vi.mocked(processor.dispatchNotifications).mockRestore();
      const notify = vi.fn();
      (processor as any).dependencies.notify = notify;
      vi.mocked(db.execute).mockResolvedValue({ rows: [{ session_id: "cs_1", user_id: "buyer", package_type: "pro", notification_status: "failed" }] } as any);
      await processor.dispatchNotifications("cs_1");
      expect(notify).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(notify).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); vi.mocked(db.execute).mockResolvedValue({ rows: [] } as any); }
  });
});
