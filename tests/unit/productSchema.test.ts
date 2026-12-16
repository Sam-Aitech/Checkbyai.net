import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import {
  ALERT_PRODUCT_IMAGE,
  COS_PRODUCT_IMAGE,
  RETURN_POLICY,
  buildAlertProducts,
  buildCosProduct,
  parseGbp,
} from "../../client/src/lib/productSchema";

const ROOT = path.join(__dirname, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

// Same shape as the plan cards in Pricing.tsx / CosPricing.tsx.
const alertPlans = [
  { name: "Alert Pass (Annual)", price: "£9.99", period: "/year", description: "Annual pass: 1 company." },
  { name: "Alert Pass Pro (Annual)", price: "£19.99", period: "/year", description: "Annual pass: up to 5 companies." },
  { name: "Alert Pass (Monthly)", price: "£24.99", period: "/month", description: "Monthly subscription: 2 companies." },
  { name: "Alert Pass Pro (Monthly)", price: "£49.99", period: "/month", description: "Monthly subscription: 5 companies." },
];

const cosPlans = [
  { name: "CoS Check (single)", priceValue: 499, description: "Pay only for the check you need." },
  { name: "CoS Credits: Starter (50 checks)", priceValue: 2499, description: "50 credits." },
  { name: "Unlimited Monthly", priceValue: 9999, period: "/month", description: "Unlimited verifications." },
  { name: "Enterprise", priceValue: 0, description: "Contact sales.", contactSales: true },
];

function offersOf(product: Record<string, any>): Array<Record<string, any>> {
  return Array.isArray(product.offers) ? product.offers : [product.offers];
}

function expectValidOffer(offer: Record<string, any>) {
  expect(offer["@type"]).toBe("Offer");
  expect(offer.price).toMatch(/^\d+(\.\d{1,2})?$/);
  expect(offer.priceCurrency).toBe("GBP");
  expect(offer.availability).toBe("https://schema.org/InStock");
  expect(offer.url).toMatch(/^https:\/\/checkbyai\.net\//);
  expect(offer.hasMerchantReturnPolicy).toEqual(RETURN_POLICY);
  // Nothing is shipped, so there is nothing true to say about shipping.
  expect(offer.shippingDetails).toBeUndefined();
}

describe("parseGbp", () => {
  it("reads plain GBP amounts", () => {
    expect(parseGbp("£24.99")).toBe("24.99");
    expect(parseGbp("£ 9.99")).toBe("9.99");
    expect(parseGbp("£1,299.00")).toBe("1299.00");
    expect(parseGbp("£5")).toBe("5");
  });

  it("returns null for anything that is not a price", () => {
    expect(parseGbp("Contact Sales")).toBeNull();
    expect(parseGbp("")).toBeNull();
    expect(parseGbp("$9.99")).toBeNull();
    expect(parseGbp("£9.99/mo")).toBeNull();
  });
});

describe("buildAlertProducts", () => {
  const products = buildAlertProducts(alertPlans);

  it("emits one Product per plan card, including the annual plans the page shows by default", () => {
    expect(products).toHaveLength(4);
    expect(products.map((p) => offersOf(p)[0].price)).toEqual(["9.99", "19.99", "24.99", "49.99"]);
  });

  it("gives every Product the required image (the Search Console critical error)", () => {
    for (const product of products) {
      expect(product["@type"]).toBe("Product");
      expect(product.image).toBe(ALERT_PRODUCT_IMAGE);
      expect(String(product.image)).toMatch(/^https:\/\/checkbyai\.net\/.+\.png$/);
      expect(product.name).toEqual(expect.any(String));
      expect(product.description).toEqual(expect.any(String));
    }
  });

  it("gives every Offer the fields Merchant listings looks for, including the return policy", () => {
    for (const product of products) expect(offersOf(product)).toHaveLength(1);
    for (const product of products) expectValidOffer(offersOf(product)[0]);
  });

  it("marks monthly plans with a MONTH price specification and leaves one-off annual passes without", () => {
    const [annual, , monthly] = products.map((p) => offersOf(p)[0]);
    expect(annual.priceSpecification).toBeUndefined();
    expect(monthly.priceSpecification).toMatchObject({ unitText: "MONTH", price: "24.99", priceCurrency: "GBP" });
  });

  it("skips plans without a numeric price", () => {
    expect(buildAlertProducts([{ name: "Enterprise", price: "Contact Sales", description: "x" }])).toEqual([]);
  });
});

describe("buildCosProduct", () => {
  const product = buildCosProduct(cosPlans) as Record<string, any>;

  it("is one Product with the CoS image and an Offer per purchasable plan", () => {
    expect(product["@type"]).toBe("Product");
    expect(product.image).toBe(COS_PRODUCT_IMAGE);
    const offers = offersOf(product);
    expect(offers.map((o) => o.name)).toEqual(["CoS Check (single)", "CoS Credits: Starter (50 checks)", "Unlimited Monthly"]);
    expect(offers.map((o) => o.price)).toEqual(["4.99", "24.99", "99.99"]);
  });

  it("gives every Offer the required fields and skips the contact-sales plan", () => {
    for (const offer of offersOf(product)) expectValidOffer(offer);
    expect(JSON.stringify(product)).not.toContain("Enterprise");
  });

  it("does not claim a genuineness verdict (the page says it is not one)", () => {
    expect(String(product.description)).toMatch(/not a genuineness verdict/i);
  });
});

describe("return policy matches the real Terms", () => {
  const terms = read("client/public/terms.html");

  it("links to an anchor that exists and states the 14-day window", () => {
    expect(RETURN_POLICY.merchantReturnLink).toBe("https://checkbyai.net/terms.html#refunds");
    expect(terms).toContain('id="refunds"');
    expect(terms).toMatch(/14-day statutory cooling-off/);
    expect(RETURN_POLICY.merchantReturnDays).toBe(14);
  });

  it("does not promise free or full returns, which the Terms do not", () => {
    expect(RETURN_POLICY).not.toHaveProperty("returnFees");
    expect(RETURN_POLICY).not.toHaveProperty("refundType");
  });
});

describe("pages build their markup from the plan data", () => {
  it.each(["client/src/pages/Pricing.tsx", "client/src/pages/CosPricing.tsx"])(
    "%s has no hand-written Product literal",
    (file) => {
      const source = read(file);
      expect(source).not.toMatch(/"@type":\s*"Product"/);
      expect(source).toMatch(/build(Alert|Cos)PricingSchema/);
    },
  );
});

describe("product images", () => {
  it.each([ALERT_PRODUCT_IMAGE, COS_PRODUCT_IMAGE])("%s exists in client/public as a 1200x630 PNG", (url) => {
    const file = path.join(ROOT, "client/public", new URL(url).pathname);
    expect(fs.existsSync(file)).toBe(true);
    const header = fs.readFileSync(file).subarray(0, 24);
    expect(header.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(header.readUInt32BE(16)).toBe(1200);
    expect(header.readUInt32BE(20)).toBe(630);
  });
});
