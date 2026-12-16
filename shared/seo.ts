/**
 * Brand and homepage SEO constants. One source for the client (home.tsx), the
 * server (seo.ts, renderLanding.ts) and the tests. client/index.html is static
 * HTML and cannot import this, so tests/seoBrand.test.ts asserts it stays in sync.
 *
 * The brand is a single token: CheckByAI, never split into separate words.
 */

export const SITE_NAME = "CheckByAI";
export const SITE_ORIGIN = "https://checkbyai.net";
export const SITE_URL = `${SITE_ORIGIN}/`;
export const SITE_LOGO_URL = `${SITE_ORIGIN}/checkbyai-logo.png`;

/** Profiles that already exist in the repo (footer link, existing schema, git remote). */
export const SITE_SAME_AS = [
  "https://www.youtube.com/@CheckByAi",
  "https://github.com/Sam-Aitech/Checkbyai.net",
] as const;

export const HOME_TITLE = `${SITE_NAME} | UK Sponsor Licence Alerts`;
export const HOME_DESCRIPTION =
  "CheckByAI provides UK sponsor licence monitoring and alerts by email, WhatsApp and SMS when an employer's licence status changes.";

/** `{Page name} | CheckByAI`. Idempotent, so the brand is never doubled. */
export function withBrand(pageName: string): string {
  const name = pageName.trim();
  return name.endsWith(`| ${SITE_NAME}`) ? name : `${name} | ${SITE_NAME}`;
}

/** schema.org Organization for the homepage only. */
export function buildOrganizationJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: SITE_URL,
    logo: SITE_LOGO_URL,
    sameAs: [...SITE_SAME_AS],
  };
}
