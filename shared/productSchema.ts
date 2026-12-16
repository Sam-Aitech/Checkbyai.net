/**
 * Product/Offer builders use the same plan inputs as visible pricing cards.
 * Digital services have no shipping details. The return policy deliberately
 * does not promise free/full refunds: Terms allow proportionate service costs.
 */
export const SITE_URL = "https://checkbyai.net";
export const ALERT_PRODUCT_IMAGE = `${SITE_URL}/og-image.png`;
export const COS_PRODUCT_IMAGE = `${SITE_URL}/og-cos-check.png`;
const BRAND = { "@type": "Brand", name: "CheckByAI" } as const;

export const RETURN_POLICY = {
  "@type": "MerchantReturnPolicy",
  applicableCountry: "GB",
  returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
  merchantReturnDays: 14,
  merchantReturnLink: `${SITE_URL}/terms.html#refunds`,
} as const;

type JsonObject = Record<string, unknown>;

/** Returns null for anything other than a plain GBP amount. */
export function parseGbp(price: string): string | null {
  const match = price.trim().match(/^£\s*(\d[\d,]*(?:\.\d{1,2})?)$/);
  return match ? match[1].replace(/,/g, "") : null;
}

function buildOffer(price: string, period: string | undefined, url: string, extra: JsonObject = {}): JsonObject {
  const offer: JsonObject = {
    "@type": "Offer", ...extra, price, priceCurrency: "GBP",
    availability: "https://schema.org/InStock", url,
    hasMerchantReturnPolicy: RETURN_POLICY,
  };
  if (period === "/month") {
    offer.priceSpecification = {
      "@type": "UnitPriceSpecification", price, priceCurrency: "GBP", unitText: "MONTH",
    };
  }
  return offer;
}

export interface AlertPlanInput {
  name: string;
  price: string;
  period?: string;
  description: string;
}

/** Distinct plans have distinct products; annual and monthly plans are both included. */
export function buildAlertProducts(plans: AlertPlanInput[], url = `${SITE_URL}/pricing`): JsonObject[] {
  return plans.flatMap((plan) => {
    const price = parseGbp(plan.price);
    if (!price) return [];
    return [{
      "@type": "Product",
      name: `CheckByAI Notification Engine - ${plan.name}`,
      description: plan.description, image: ALERT_PRODUCT_IMAGE, brand: BRAND,
      offers: buildOffer(price, plan.period, url),
    }];
  });
}

export interface CosPlanInput {
  name: string;
  priceValue: number; // pence
  period?: string;
  description: string;
  contactSales?: boolean;
}

/** A single CoS product with one offer per paid pack/subscription, excluding contact-sales plans. */
export function buildCosProduct(plans: CosPlanInput[], url = `${SITE_URL}/cos-pricing`): JsonObject {
  return {
    "@type": "Product",
    name: "CheckByAI CoS Verification",
    description: "Technical risk analysis of UK Certificate of Sponsorship documents for visa applicants. Hidden metadata, formatting and reference-pattern signals for human review — not a genuineness verdict.",
    image: COS_PRODUCT_IMAGE,
    brand: BRAND,
    offers: plans
      .filter((plan) => !plan.contactSales && plan.priceValue > 0)
      .map((plan) => buildOffer((plan.priceValue / 100).toFixed(2), plan.period, url, {
        name: plan.name, description: plan.description,
      })),
  };
}
