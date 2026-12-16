// Home page copy shared by the React page (HeroSection), the crawler render (server/ssr) and the
// static fallback in client/index.html. Plain text only: no <, > or &, so it can be emitted into
// HTML unescaped. tests/unit/homeCopy.test.ts and server/ssr/__tests__ keep the three in step.

export const HOME_H1 = "Get notified when your sponsor's licence changes";

export const HOME_LEAD =
  "Search any UK employer for free. Then get an email or WhatsApp digest when a sponsor licence is revoked, downgraded or changed, so you can act early.";

export const HOME_SEO_PARAGRAPH =
  "Independent monitoring of the public Home Office register of licensed sponsors. Search any employer for free, with no account. Paid plans send a digest by email, WhatsApp or SMS when a sponsor's licence changes, on a same-day or twice-daily schedule. Alert Pass Pro also sends sponsored job alerts and includes a limited number of Certificate of Sponsorship document checks.";
