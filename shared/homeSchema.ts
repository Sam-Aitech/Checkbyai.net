import { HOME_DESCRIPTION, SITE_NAME, SITE_URL } from "./seo";
import { buildPageSchema } from "./structuredData";

/** Application markup belongs only to the homepage, not the reusable HTML shell. */
export function buildHomeSchema() {
  return buildPageSchema([
    {
      "@type": "WebApplication",
      name: "CheckByAI - UK Sponsor Licence Monitoring",
      alternateName: ["Alert Pass", "Sponsor Licence Monitor", "UK Sponsor Alert"],
      url: SITE_URL,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description: HOME_DESCRIPTION,
      featureList: [
        "Sponsor licence status monitoring",
        "Email, WhatsApp and SMS alerts",
        "Same-day and twice-daily alert tiers",
        "Sponsor change history",
        "Sponsored job opportunity alerts (Alert Pass Pro)",
        "AI-assisted Certificate of Sponsorship verification (separate product)",
      ],
      offers: {
        "@type": "Offer", name: "Free UK sponsor register search",
        price: "0", priceCurrency: "GBP", url: `${SITE_URL}sponsors`,
      },
    },
    {
      "@type": "WebSite", name: SITE_NAME,
      alternateName: "checkbyai.net", url: SITE_URL,
      potentialAction: {
        "@type": "SearchAction",
        target: "https://checkbyai.net/sponsor-monitor?q={search_term_string}",
        "query-input": "required name=search_term_string",
      },
    },
  ]);
}
