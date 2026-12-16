import { buildAlertProducts, buildCosProduct, type AlertPlanInput, type CosPlanInput } from "./productSchema";
import { buildFaqSchema, buildPageSchema } from "./structuredData";

/** Plan inputs are the same objects used by the visible pricing cards. */
export function buildAlertPricingSchema(plans: AlertPlanInput[]) {
  return buildPageSchema([
    ...buildAlertProducts(plans),
    buildFaqSchema([
      {
        question: "What is the difference between Alert Pass and Alert Pass Pro?",
        answer: "Alert Pass (£29.99/year or £4.99/month) monitors up to 3 employers with email and WhatsApp alerts the morning after our nightly register check. Alert Pass Pro (Monthly) (£49.99/mo) monitors up to 5 companies with alerts delivered twice daily at 07:00 and 19:00 UTC via email, WhatsApp, and SMS, plus 5 CoS verification checks per month. A free weekly Friday summary is also available and can be up to 7 days behind.",
      },
      {
        question: "Can I cancel my subscription anytime?",
        answer: "Yes, you can cancel your CheckByAI subscription at any time. Your monitoring will continue until the end of your current billing period.",
      },
      {
        question: "How are alerts delivered?",
        answer: "Alert Pass subscribers receive alerts via email and WhatsApp the morning after the nightly register check. Alert Pass Pro (Monthly) subscribers receive alerts via email, WhatsApp, and SMS twice daily at 07:00 and 19:00 UTC. Free watchers receive a weekly Friday summary only.",
      },
    ]),
  ]);
}

export function buildCosPricingSchema(plans: CosPlanInput[]) {
  return buildPageSchema([
    buildCosProduct(plans),
    {
      "@type": "Service",
      name: "Certificate of Sponsorship Verification",
      description: "Technical risk analysis of UK Certificate of Sponsorship documents — not a genuineness verdict; only the Home Office decides.",
      provider: { "@type": "Organization", name: "CheckByAI", url: "https://checkbyai.net" },
      areaServed: { "@type": "Country", name: "United Kingdom" },
      serviceType: "Document Verification",
    },
  ]);
}
