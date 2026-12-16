import { describe, it, expect, vi } from "vitest";
import { configureUnlimitedMonthly } from "../scripts/configure-unlimited-monthly";

function fixture() {
  const old = { id: "price_old", product: "prod_unlimited", active: true, currency: "gbp",
    unit_amount: 9999, type: "one_time", metadata: {}, tax_behavior: "inclusive" };
  const monthly = { ...old, id: "price_monthly", type: "recurring",
    recurring: { interval: "month", interval_count: 1 }, metadata: { packageType: "unlimited" } };
  const stripe: any = {
    products: {
      list: vi.fn(async () => ({ has_more: false, data: [{
        id: "prod_unlimited", name: "Unlimited Monthly", active: true, livemode: true, metadata: {},
      }] })),
      update: vi.fn(async () => ({})),
    },
    prices: {
      list: vi.fn(async () => ({ has_more: false, data: [old] })),
      create: vi.fn(async () => monthly), update: vi.fn(async () => ({})),
      retrieve: vi.fn(async () => monthly),
    },
    paymentLinks: {
      list: vi.fn(async () => ({ has_more: false, data: [
        { id: "link_old", active: true }, { id: "link_other", active: true },
      ] })),
      listLineItems: vi.fn(async (id: string) => ({ has_more: false, data: [{
        quantity: 1, price: id === "link_old" ? old : { ...old, product: "prod_other" },
      }] })),
      update: vi.fn(async () => ({})),
    },
  };
  return { stripe, old, monthly };
}
describe("approved Unlimited monthly catalog correction", () => {
  it("defaults to a read-only preview", async () => {
    const { stripe } = fixture();
    expect(await configureUnlimitedMonthly(stripe)).toMatchObject({ apply: false, obsoletePrices: 1, obsoletePaymentLinks: 1 });
    expect(stripe.prices.create).not.toHaveBeenCalled();
    expect(stripe.products.update).not.toHaveBeenCalled();
    expect(stripe.paymentLinks.update).not.toHaveBeenCalled();
  });
  it("creates GBP 99.99/month once and retires only this product's one-time checkout", async () => {
    const { stripe } = fixture();
    expect(await configureUnlimitedMonthly(stripe, true)).toMatchObject({ amount: 9999, interval: "month", apply: true });
    expect(stripe.prices.create).toHaveBeenCalledWith(expect.objectContaining({
      unit_amount: 9999, currency: "gbp", recurring: { interval: "month", interval_count: 1 }, tax_behavior: "inclusive",
    }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
    expect(stripe.products.update).toHaveBeenCalledWith("prod_unlimited", expect.objectContaining({ default_price: "price_monthly" }));
    expect(stripe.paymentLinks.update).toHaveBeenCalledExactlyOnceWith("link_old", { active: false });
    expect(stripe.prices.update).toHaveBeenCalledExactlyOnceWith("price_old", { active: false });
  });
  it("reuses an existing correct monthly price on a repeated run", async () => {
    const { stripe, monthly } = fixture();
    stripe.prices.list.mockResolvedValue({ has_more: false, data: [monthly] });
    stripe.paymentLinks.list.mockResolvedValue({ has_more: false, data: [] });
    await configureUnlimitedMonthly(stripe, true);
    expect(stripe.prices.create).not.toHaveBeenCalled();
  });
  it("does not mutate a mismatched or ambiguous catalog", async () => {
    const { stripe } = fixture();
    stripe.products.list.mockResolvedValue({ has_more: false, data: [
      { name: "Unlimited Monthly", livemode: true, metadata: { packageType: "master" } },
    ] });
    await expect(configureUnlimitedMonthly(stripe, true)).rejects.toThrow("conflicts");
    expect(stripe.prices.create).not.toHaveBeenCalled();
  });
  it("does not retire a bundle containing a different product", async () => {
    const { stripe, old } = fixture();
    stripe.paymentLinks.listLineItems.mockResolvedValue({ has_more: false, data: [
      { quantity: 1, price: old }, { quantity: 1, price: { ...old, product: "prod_other" } },
    ] });
    await expect(configureUnlimitedMonthly(stripe, true)).rejects.toThrow("bundle");
    expect(stripe.products.update).not.toHaveBeenCalled();
  });
});
