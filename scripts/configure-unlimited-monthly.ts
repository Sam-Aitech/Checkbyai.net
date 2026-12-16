import Stripe from "stripe";
import { STRIPE_API_VERSION } from "../server/utils/stripeApiVersion";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

type CatalogClient = Pick<Stripe, "products" | "prices" | "paymentLinks">;
const MONTHLY_AMOUNT = 9999;
const productId = (p: Stripe.Price) => typeof p.product === "string" ? p.product : p.product.id;
const isMonthly = (p: Stripe.Price) => p.active && p.currency === "gbp" && p.unit_amount === MONTHLY_AMOUNT
  && p.type === "recurring" && p.recurring?.interval === "month" && p.recurring.interval_count === 1;
const isObsolete = (p: Stripe.Price) => p.active && p.currency === "gbp"
  && p.unit_amount === MONTHLY_AMOUNT && p.type === "one_time";

export async function configureUnlimitedMonthly(stripe: CatalogClient, apply = false) {
  const products = await stripe.products.list({ active: true, limit: 100 });
  // Fail explicitly instead of potentially overlooking another matching product.
  if (products.has_more) throw new Error("Product catalog needs paginated manual review");
  const matches = products.data.filter(p => p.name === "Unlimited Monthly");
  if (matches.length !== 1) throw new Error("Expected exactly one existing Unlimited Monthly product");
  const product = matches[0];
  if (!product.livemode) throw new Error("Expected the existing live product");
  if (product.metadata.packageType && product.metadata.packageType !== "unlimited") {
    throw new Error("Existing product metadata conflicts with the Unlimited plan");
  }
  const prices = await stripe.prices.list({ product: product.id, active: true, limit: 100 });
  if (prices.has_more) throw new Error("Price catalog needs paginated manual review");
  const monthly = prices.data.filter(isMonthly);
  if (monthly.length > 1) throw new Error("Multiple matching monthly prices need manual review");
  const obsolete = prices.data.filter(isObsolete);
  if (!monthly.length && !obsolete.length) throw new Error("Expected the existing GBP 99.99 price");

  const links = await stripe.paymentLinks.list({ limit: 100 });
  if (links.has_more) throw new Error("Payment link catalog needs paginated manual review");
  const obsoleteLinks: string[] = [];
  // Identify links by their actual Stripe line items, not a guessed URL.
  for (const link of links.data.filter(l => l.active)) {
    const items = await stripe.paymentLinks.listLineItems(link.id, { limit: 100 });
    if (items.data.some(i => i.price && productId(i.price) === product.id && isObsolete(i.price))) {
      if (items.has_more || items.data.length !== 1 || items.data[0].quantity !== 1) {
        throw new Error("An Unlimited bundle payment link needs manual review");
      }
      obsoleteLinks.push(link.id);
    }
  }

  if (!apply) return {
    apply: false, currency: "gbp", amount: MONTHLY_AMOUNT, interval: "month",
    monthlyPriceExists: !!monthly.length, obsoletePrices: obsolete.length,
    obsoletePaymentLinks: obsoleteLinks.length,
  };

  const previous = obsolete[0];
  const price = monthly[0] ?? await stripe.prices.create({
    product: product.id, currency: "gbp", unit_amount: MONTHLY_AMOUNT,
    recurring: { interval: "month", interval_count: 1 },
    metadata: { ...(previous?.metadata ?? {}), packageType: "unlimited" },
    ...(previous?.tax_behavior === "inclusive" || previous?.tax_behavior === "exclusive"
      ? { tax_behavior: previous.tax_behavior } : {}),
  }, { idempotencyKey: `checkbyai:unlimited-monthly:${product.id}:gbp:9999` });
  if (!isMonthly(price)) throw new Error("Created price did not match the approved monthly configuration");

  // Only catalog settings change. No customers, subscriptions, invoices,
  // payment intents, or application wallet/entitlement records are updated.
  await stripe.products.update(product.id, {
    default_price: price.id, metadata: { ...product.metadata, packageType: "unlimited" },
  });
  if (price.metadata.packageType !== "unlimited") {
    await stripe.prices.update(price.id, { metadata: { ...price.metadata, packageType: "unlimited" } });
  }
  for (const linkId of obsoleteLinks) await stripe.paymentLinks.update(linkId, { active: false });
  for (const old of obsolete) await stripe.prices.update(old.id, { active: false });

  const confirmed = await stripe.prices.retrieve(price.id);
  if (!isMonthly(confirmed) || confirmed.metadata.packageType !== "unlimited") {
    throw new Error("Monthly price verification failed");
  }
  return {
    apply: true, currency: confirmed.currency, amount: confirmed.unit_amount,
    interval: confirmed.recurring!.interval, monthlyPriceExists: true,
    obsoletePricesArchived: obsolete.length, obsoletePaymentLinksDisabled: obsoleteLinks.length,
  };
}

async function main() {
  // Use exactly the existing application's account, not a replacement connector.
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !/^(sk|rk)_live_/.test(key)) throw new Error("A live application Stripe credential is required");
  const stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION });
  console.log(JSON.stringify(await configureUnlimitedMonthly(stripe, process.argv.includes("--apply"))));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    // Stripe credential errors can contain key fragments; never print raw errors.
    console.error("Unlimited monthly catalog configuration failed. No customer charges were initiated.");
    process.exitCode = 1;
  });
}
