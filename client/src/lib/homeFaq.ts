// Home page questions. Prices, plan names, digest times and the refund window are written to
// match alertPlans.ts, planTiers.ts and RETURN_POLICY; tests/unit/planFacts.test.ts enforces it.

export interface FaqItem {
  id: string;
  q: string;
  a: string;
}

export const HOME_FAQ: FaqItem[] = [
  {
    id: "cost",
    q: "What does it cost?",
    a: "Searching the register is free, and a free weekly Friday summary is available for one employer (it can be up to 7 days behind). Alert Pass is £29.99 a year (or £4.99 a month) for up to 3 employers, with email and WhatsApp alerts the morning after our nightly register check. It auto-renews and you can cancel anytime. Alert Pass Pro is £49.99 a month for up to 5 companies. Details are on the pricing page.",
  },
  {
    id: "how",
    q: "How does monitoring work?",
    a: "On weeknights at about 00:30 UTC we download the published Home Office register and compare it with the previous version. Additions, removals, downgrades and route changes are recorded. If a company you watch has changed, you get an alert by the channels your plan includes: the next morning for Alert Pass, and at 07:00 and 19:00 UTC for Alert Pass Pro. The free plan gets a weekly Friday summary only.",
  },
  {
    id: "official",
    q: "Is this official?",
    a: "No. CheckByAI is an independent service and is not affiliated with the Home Office or UKVI. We read the public register and tell you what changed. Always confirm a status on GOV.UK before you act, and take legal advice for decisions about your visa.",
  },
  {
    id: "missed-night",
    q: "What happens if the register does not update one night?",
    a: "The Home Office sometimes skips a publish, for example at weekends and on bank holidays. We detect that, skip the comparison for the night and carry on when a new register appears, so you are not sent false alerts.",
  },
  {
    id: "prospective",
    q: "Can I monitor a company I do not work for yet?",
    a: "Yes. Many people watch a prospective employer before accepting an offer, or a former employer while an application is pending. Any licensed UK sponsor can go on your watchlist.",
  },
  {
    id: "refunds",
    q: "What is the refund policy?",
    a: "If you cancel within 14 days of buying and the service has not started, you get a full refund. After 14 days refunds are not available. The full wording is in our Terms of service.",
  },
];
