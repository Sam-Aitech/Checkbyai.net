import type { Express } from "express";
import * as fs from "fs";
import * as path from "path";
import { getAppUrl } from "../utils/appUrl";
import { db } from "../db";
import { eq, desc } from "drizzle-orm";
import { sponsorCanonical, sponsorChanges } from "@shared/schema";
import { toSlug, sponsorSitemapPaths } from "./sponsorPages";
import { logger } from "../utils/logger";
import {
  buildSponsorSeoBody,
  buildSponsorJsonLd,
  statusLabel,
  escapeHtml as escapeAttr,
  toSafeJsonLd,
  ROOT_INJECTION_REGEX,
} from "../utils/sponsorSeoHtml";
import { ROUTE_SSR_BODIES } from "../ssr/renderRoutePage";
import { renderLandingPage } from "../ssr/renderLanding";
import { SITE_NAME, HOME_TITLE, HOME_DESCRIPTION, withBrand } from "@shared/seo";
import { cacheGet, cacheSet } from "../utils/redisClient";
import { PUBLIC_RENDER_ROUTES, STATIC_GUIDES, isClientRoute } from "@shared/publicRoutes";
import { publicPageContent } from "../ssr/publicPageContent";
import { renderPublicListing } from "../ssr/renderPublicListings";
import { asyncHandler } from "../lib/errorHandler";

// In-memory HTML template cache — eliminates repeated disk reads per bot request.
// Key = resolved file path; value = file contents (string).
// Cleared in tests by setting htmlCache = new Map() if needed.
const htmlCache = new Map<string, string>();

function readHtmlTemplate(filePath: string): string | null {
  const cached = htmlCache.get(filePath);
  if (cached) return cached;
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, "utf-8");
    htmlCache.set(filePath, content);
    return content;
  } catch {
    return null;
  }
}

// Use Vite's source shell for SSR routes in development so it can transform
// `/src/main.tsx`; production requests should use the hashed built assets.
const BUILT_HTML_PATH = path.resolve("dist/public/index.html");
const SOURCE_HTML_PATH = path.resolve("client/index.html");
const HTML_PATHS = process.env.NODE_ENV === 'production'
  ? [BUILT_HTML_PATH, SOURCE_HTML_PATH]
  : [SOURCE_HTML_PATH, BUILT_HTML_PATH];

const CORE_URLS: Array<{ path: string; priority: string; changefreq: string }> = [
  { path: '/', priority: '1.0', changefreq: 'weekly' },
  { path: '/sponsor-monitor', priority: '0.9', changefreq: 'daily' },
  { path: '/sponsors', priority: '0.9', changefreq: 'daily' },
  { path: '/pricing', priority: '0.9', changefreq: 'weekly' },
  { path: '/cos-pricing', priority: '0.8', changefreq: 'weekly' },
  { path: '/dashboard', priority: '0.8', changefreq: 'weekly' },
  { path: '/sponsor-changes', priority: '0.8', changefreq: 'daily' },
  { path: '/ai-guide', priority: '0.7', changefreq: 'monthly' },
  { path: '/cos-guide', priority: '0.7', changefreq: 'monthly' },
  { path: '/technology', priority: '0.7', changefreq: 'monthly' },
  { path: '/api-docs', priority: '0.6', changefreq: 'monthly' },
  { path: '/about', priority: '0.6', changefreq: 'monthly' },
  { path: '/check-fake-cos', priority: '0.8', changefreq: 'monthly' },
  { path: '/what-to-do-fake-cos', priority: '0.8', changefreq: 'monthly' },
  ...STATIC_GUIDES.map(guide => ({ path: guide.path, priority: '0.7', changefreq: 'monthly' })),
];

// Shared <title>/meta/og/twitter/canonical rewrite for route-level SSR and
// bot meta injection — single copy so the two call sites can't drift.
function rewriteRouteMeta(
  html: string,
  routePath: string,
  meta: { title: string; description: string; canonicalPath?: string; robots?: string },
): string {
  const t = escapeAttr(meta.title);
  const d = escapeAttr(meta.description);
  const canonicalPath = meta.canonicalPath ?? routePath;
  const canonical = escapeAttr(`${getAppUrl()}${canonicalPath === "/" ? "/" : canonicalPath}`);

  html = html.replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`);
  html = html.replace(/<meta name="title" content="[^"]*"/, `<meta name="title" content="${t}"`);
  html = html.replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${d}"`);
  if (meta.robots) {
    html = html.replace(
      /<meta name="robots" content="[^"]*"/i,
      `<meta name="robots" content="${escapeAttr(meta.robots)}"`,
    );
  }
  html = html.replace(/<meta property="og:title" content="[^"]*"/, `<meta property="og:title" content="${t}"`);
  html = html.replace(/<meta property="og:description" content="[^"]*"/, `<meta property="og:description" content="${d}"`);
  html = html.replace(/<meta property="og:site_name" content="[^"]*"/, `<meta property="og:site_name" content="${SITE_NAME}"`);
  html = html.replace(/<meta property="og:url" content="[^"]*"/, `<meta property="og:url" content="${canonical}"`);
  html = html.replace(/<meta property="twitter:title" content="[^"]*"/, `<meta property="twitter:title" content="${t}"`);
  html = html.replace(/<meta property="twitter:description" content="[^"]*"/, `<meta property="twitter:description" content="${d}"`);
  html = html.replace(/<meta property="twitter:url" content="[^"]*"/, `<meta property="twitter:url" content="${canonical}"`);
  html = html.replace(/<link rel="canonical" href="[^"]*"/, `<link rel="canonical" href="${canonical}"`);
  return html;
}

/** Accept-header gate shared by every HTML-only SEO handler. */
function wantsHtml(req: any): boolean {
  const accept = req.headers["accept"] || "";
  return !accept || accept.includes("text/html") || accept.includes("*/*");
}

/** First available shell template (built output, then dev source). */
function readShellTemplate(): string | null {
  for (const p of HTML_PATHS) {
    const html = readHtmlTemplate(p);
    if (html) return html;
  }
  return null;
}

/** Send an HTML page with a CDN-friendly cache header. */
function sendHtmlPage(res: any, html: string): void {
  res.set("Content-Type", "text/html");
  res.set("Cache-Control", "public, max-age=3600");
  res.send(html);
}

export function registerSeoRoutes(app: Express): void {

  // The old standalone page described a different CoS product and made claims
  // the current technical-risk service does not make. Keep legacy links useful
  // without serving stale or contradictory copy.
  app.get(['/cos-check-ai', '/cos-check-ai.html'], (_req, res) => {
    res.redirect(301, '/cos-pricing');
  });

  // Sitemap INDEX — points to core pages + 124k sponsor detail pages
  app.get('/sitemap.xml', asyncHandler(async (_req, res) => {
    const today = new Date().toISOString().split('T')[0];
    const baseUrl = getAppUrl();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${baseUrl}/sitemap-core.xml</loc>
  </sitemap>
${(await sponsorSitemapPaths()).map(leaf => `  <sitemap>
    <loc>${baseUrl}${leaf}</loc>
    <lastmod>${today}</lastmod>
  </sitemap>`).join("\n")}
</sitemapindex>`;
    res.set('Content-Type', 'application/xml');
    res.send(xml);
  }));

  // Core pages sitemap (static routes)
  app.get('/sitemap-core.xml', (req, res) => {
    const baseUrl = getAppUrl();
    const urlEntries = CORE_URLS.map(u => `  <url>
    <loc>${baseUrl}${u.path}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries}
</urlset>`;
    res.set('Content-Type', 'application/xml');
    res.send(xml);
  });

  app.get('/robots.txt', (req, res) => {
    const privateRules = `Disallow: /api/
Allow: /api/sponsors/directory?
Allow: /api/sponsors/directory$
Allow: /api/sponsor-changes?
Allow: /api/sponsor-changes$
Disallow: /admin
Disallow: /uploads/
Disallow: /pro-dashboard
Disallow: /dashboard/sponsor
Disallow: /history
Disallow: /checkout/
Disallow: /receipt/`;
    const content = `User-agent: *
Allow: /
${privateRules}

Sitemap: ${getAppUrl()}/sitemap.xml

User-agent: GPTBot
Allow: /
${privateRules}
Allow: /llms.txt
Allow: /llms-full.txt

User-agent: ChatGPT-User
Allow: /
${privateRules}

User-agent: Google-Extended
Allow: /
${privateRules}

User-agent: PerplexityBot
Allow: /
${privateRules}

User-agent: ClaudeBot
Allow: /
${privateRules}

User-agent: Applebot-Extended
Allow: /
${privateRules}`;

    res.set('Content-Type', 'text/plain');
    res.send(content);
  });

  const llmsBaseContent = `# CheckByAI - UK Sponsor Licence Monitor & CoS Verification

> Weeknight monitoring of the UK Home Office Register of Licensed Sponsors with next-morning (Alert Pass) and twice-daily (Alert Pass Pro, 07:00 & 19:00 UTC) digest alerts when licences change. Plus AI-powered Certificate of Sponsorship verification.

## Products

- [CoS Verification](${getAppUrl()}/cos-pricing): Technical risk analysis of Certificate of Sponsorship documents. Not a genuineness verdict; only the Home Office can confirm CoS validity.
- [Notification Engine](${getAppUrl()}/pricing): UK sponsor licence monitoring via scheduled digests. Get alerted via WhatsApp, email, and SMS when your employer's licence status changes. Alert Pass is £29.99/year or £4.99/month; Alert Pass Pro is £49.99/month.
- [Free Sponsor Search](${getAppUrl()}/sponsor-monitor): Search the UK Home Office Register of Licensed Sponsors for free. Check if any company holds a valid sponsor licence.

## Key Pages

- [Sponsor Licence Monitor](${getAppUrl()}/sponsor-monitor): Search and monitor UK sponsor licences
- [Recent Changes](${getAppUrl()}/sponsor-changes): Daily updates to the UK sponsor register
- [Notification Plans](${getAppUrl()}/pricing): Alert Pass (£29.99/year or £4.99/month) and Alert Pass Pro (£49.99/month) alert plans
- [CoS Check Plans](${getAppUrl()}/cos-pricing): Document verification credit packages
- [5 Signs Your CoS Might Be Fake](${getAppUrl()}/check-fake-cos): How to spot a fake Certificate of Sponsorship
- [Bought a Fake CoS?](${getAppUrl()}/what-to-do-fake-cos): What to do if you've been scammed with a fraudulent CoS
- [About CheckByAI](${getAppUrl()}/about): Our mission to stop visa fraud
- [Our Technology](${getAppUrl()}/technology): How our AI verification works
${STATIC_GUIDES.map(guide => `- [${guide.label}](${getAppUrl()}${guide.path})`).join("\n")}

## About

CheckByAI is a UK-focused immigration technology platform. We monitor the Home Office Register of Licensed Sponsors daily and alert subscribers when changes affect their employer. Our CoS tool provides technical document risk analysis, not proof of authenticity or Home Office confirmation.

Website: ${getAppUrl()}`;

  const llmsFullExtra = `

## Detailed Product Information

### Notification Engine (Primary Product)
The Notification Engine monitors the UK Home Office Register of Licensed Sponsors, which lists all companies authorised to sponsor migrant workers. A sponsor licence change can affect sponsored workers. Check current GOV.UK guidance for the steps that apply.

**Alert Pass - £29.99/year or £4.99/month**
- Monitor up to 3 employers
- Email and WhatsApp alerts
- Next-morning alerts after the nightly register check

**Alert Pass Pro - £49.99/month**
- Monitor up to 5 companies
- Email, WhatsApp, and SMS alerts
- Twice-daily alerts (07:00 and 19:00 UTC)
- 90-day change history
- 5 CoS verification checks per month
- Priority support

### CoS Verification
AI-powered analysis of Certificate of Sponsorship PDF documents for signs of tampering.

CheckByAI provides technical document risk analysis, not a genuineness verdict. It can flag metadata, formatting and reference-pattern risk signals, but cannot access the Home Office Sponsorship Management System or confirm that a CoS was assigned. Results may be Suspicious or Inconclusive and require human review. A low-risk result is not proof of authenticity, and human review is not Home Office confirmation. Contact the sponsor independently or seek regulated immigration advice if you have concerns. Only the Home Office can confirm CoS validity and decide immigration applications.

### Free Features
- One free sponsor licence search per 24 hours (no account required)
- View recent register changes
- Educational guides on CoS verification

## Common Questions

Q: What happens when a sponsor licence is revoked?
A: A sponsor licence change can affect sponsored workers. Check current GOV.UK guidance for the steps that apply to your situation. Our alerts help you act fast.

Q: Is the free search really free?
A: Yes. Anyone can search the sponsor register once per day without creating an account.

Q: How quickly do you detect changes?
A: We check the Home Office register every weeknight (~00:30 UTC). Alert Pass subscribers receive a next-morning alert; Alert Pass Pro subscribers receive twice-daily digests at 07:00 and 19:00 UTC.

Q: Do you store uploaded documents?
A: No. Documents are analysed in memory and permanently deleted immediately after verification. We only retain the verification result metadata.`;

  app.get('/llms.txt', (req, res) => {
    res.set('Content-Type', 'text/plain');
    res.send(llmsBaseContent);
  });

  app.get('/llms-full.txt', (req, res) => {
    res.set('Content-Type', 'text/plain');
    res.send(llmsBaseContent + llmsFullExtra);
  });

  // ── Dynamic meta injection for /sponsor/:id/:slug bot requests ──────────────
  // For real browsers the React page handles the title; for bots (and social
  // link previews) we read the DB and return fully-populated HTML.
  app.get('/sponsor/:id{/:slug}', async (req: any, res, next) => {
    // Vite must own HTML transformation in development; SEO SSR is for
    // production crawlers and social previews.
    const id = parseInt(req.params.id, 10);
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id)) {
      res.set("X-Robots-Tag", "noindex, follow");
      return res.status(404).send("Sponsor not found");
    }

    try {
      // Fully rendered page is cached per sponsor; the nightly monitor job
      // flushes "sponsors:*" so pages refresh after each register update.
      const pageCacheKey = `sponsors:seopage:${id}`;
      const cachedPage = process.env.NODE_ENV === "development" || !wantsHtml(req)
        ? null : await cacheGet<string>(pageCacheKey);
      if (cachedPage) {
        res.set("Content-Type", "text/html");
        res.set("Cache-Control", "public, max-age=3600");
        res.send(cachedPage);
        return;
      }

      const [sponsor] = await db
        .select()
        .from(sponsorCanonical)
        .where(eq(sponsorCanonical.id, id))
        .limit(1);

      if (!sponsor) {
        res.set('X-Robots-Tag', 'noindex, follow');
        return res.status(404).type("html").send('<!doctype html><html lang="en"><title>Sponsor not found</title><h1>Sponsor not found</h1><a href="/sponsors">Browse the sponsor register</a></html>');
      }
      // Validate existence in development too, but leave HTML transformation to Vite.
      if (process.env.NODE_ENV === "development" || !wantsHtml(req)) return next();

      const recentChanges = await db
        .select({
          changeType:    sponsorChanges.changeType,
          snapshotDate:  sponsorChanges.snapshotDate,
          previousValue: sponsorChanges.previousValue,
          newValue:      sponsorChanges.newValue,
        })
        .from(sponsorChanges)
        .where(eq(sponsorChanges.fingerprint, sponsor.fingerprint))
        .orderBy(desc(sponsorChanges.detectedAt))
        .limit(10);

      const base = getAppUrl();
      const slug = toSlug(sponsor.currentName);
      const canonical = `${base}/sponsor/${id}/${slug}`;

      const label = statusLabel(sponsor.status);

      const location  = sponsor.townCity ? ` in ${sponsor.townCity}` : '';
      const routePart = sponsor.route     ? ` (${sponsor.route})`    : '';
      const grantedYr = sponsor.grantedAt ? new Date(sponsor.grantedAt).getFullYear() : null;

      const title =
        `${sponsor.currentName} — ${label} UK Sponsor Licence | CheckByAI`;

      const description = sponsor.status === 'REMOVED_REVOKED'
        ? `${sponsor.currentName}${location} no longer appears on the UK sponsor register. ` +
          `A sponsor licence change can affect sponsored workers — check GOV.UK guidance. See full licence history on CheckByAI.`
        : `${sponsor.currentName}${location} holds a ${label} UK sponsor licence${routePart}` +
          `${grantedYr ? `, active since ${grantedYr}` : ''}. ` +
          `Get alerted if their status changes — free on CheckByAI.`;

      const schema = toSafeJsonLd({
        "@context": "https://schema.org",
        "@type":    "Organization",
        "name":     sponsor.currentName,
        "url":      canonical,
        ...(sponsor.townCity ? {
          "address": {
            "@type":           "PostalAddress",
            "addressLocality": sponsor.townCity,
            "addressCountry":  "GB",
          },
        } : {}),
      });

      // Try built path first (production), fall back to source (dev) — both cached in memory
      let html: string | null = null;
      for (const p of HTML_PATHS) {
        html = readHtmlTemplate(p);
        if (html) break;
      }
      if (!html) return next();

      html = rewriteRouteMeta(html, `/sponsor/${id}/${slug}`, { title, description });
      const jsonLd = buildSponsorJsonLd(sponsor, canonical, base);
      html = html.replace('</head>', `<script type="application/ld+json">${schema}</script>\n${jsonLd}\n</head>`);

      // Replace the generic shell content inside #root with server-rendered
      // sponsor content so crawlers index real page content (status, history,
      // FAQ) instead of the generic marketing fallback. Browsers get it too on
      // first paint, then React's createRoot().render() overwrites it — a
      // plain client-side remount, not hydration. Explicit SSR markers keep
      // this independent of where Vite places scripts in the built shell.
      //
      // Uses a replacer function, not a `$1${seoBody}$2` replacement string —
      // seoBody is DB-sourced and a literal "$" in it (a `$&`/`$1`/etc.
      // sequence) would otherwise be interpreted as a replacement-pattern
      // token by String.replace and corrupt the output.
      const seoBody = buildSponsorSeoBody(sponsor, recentChanges);
      const preInjectionHtml = html;
      html = html.replace(
        ROOT_INJECTION_REGEX,
        (_match, p1: string, p2: string) => `${p1}${seoBody}${p2}`,
      );

      res.set('Content-Type', 'text/html');
      // CDN-friendly: sponsor pages are static between nightly runs
      res.set('Cache-Control', 'public, max-age=3600');

      if (html === preInjectionHtml) {
        // #root template didn't match (e.g. build shell changed shape) —
        // the shell shipped without our SEO body. Serve it anyway (still
        // better than a 404) but don't cache a broken render for 6h.
        logger.warn({ sponsorId: id }, 'Sponsor SEO body injection did not match #root template; not caching');
        res.send(html);
        return;
      }

      await cacheSet(pageCacheKey, html, 21600); // 6h; flushed nightly via sponsors:*
      res.send(html);
    } catch (err) {
      logger.error({ err }, 'Sponsor page meta injection error:');
      res.status(503).set("Retry-After", "60").send("Sponsor information is temporarily unavailable");
    }
  });

  // Shared by /dashboard and its /verify-cos alias — one copy, not two.
  const dashboardMeta = {
    title: 'Certificate of Sponsorship Risk Check | Technical Analysis | CheckByAI',
    description: 'Upload your Certificate of Sponsorship PDF for technical risk analysis — hidden metadata, formatting and reference-pattern signals. Not a genuineness verdict; only the Home Office decides.',
  };

  const seoMetaMap: Record<string, {
    title: string;
    description: string;
    canonicalPath?: string;
    robots?: string;
  }> = {
    '/': {
      title: HOME_TITLE,
      description: HOME_DESCRIPTION,
    },
    '/sponsor-monitor': {
      title: 'Is Your Employer\'s Sponsor Licence Still Valid? | Free Check | CheckByAI',
      description: 'Check any UK employer\'s sponsor licence status for free. Get alerted if it\'s revoked, suspended or downgraded — before it affects your visa.',
    },
    '/pricing': {
      title: 'Protect Your Visa | Sponsor Licence Alerts from £29.99/year | CheckByAI',
      description: 'Never be blindsided by a sponsor licence revocation. Get WhatsApp and email alerts. Alert Pass £29.99/year or £4.99/month (3 employers, next-morning alerts), Alert Pass Pro £49.99/month (5 companies, SMS + twice-daily alerts).',
    },
    '/sponsors': {
      title: 'UK Licensed Sponsor Register — Browse 124,000+ Employers | CheckByAI',
      description: 'Search and browse the UK Home Office Register of Licensed Sponsors (licence listings only — not CoS document verification). Updated daily from official gov.uk data.',
    },
    '/cos-pricing': {
      title: 'CoS Fraud-Risk Check | Technical Document Analysis | CheckByAI',
      description: 'Worried your Certificate of Sponsorship might be fake? Get technical risk analysis — hidden metadata, formatting and reference-pattern signals. Not a genuineness verdict; only the Home Office decides.',
    },
    '/sponsor-changes': {
      title: 'UK Sponsor Licence Revocations Today | Live Register Updates | CheckByAI',
      description: 'Which UK sponsor licences were revoked today? See live changes from the Home Office register — additions, removals, downgrades — updated daily.',
    },
    '/dashboard': dashboardMeta,
    '/verify-cos': { ...dashboardMeta, canonicalPath: '/dashboard' },
    '/technology': {
      title: 'How We Detect Fake Documents | Forensic AI Technology | CheckByAI',
      description: 'Learn how our forensic AI analyzes Certificates of Sponsorship through metadata forensics, pattern analysis, and machine learning.',
    },
    '/ai-guide': {
      title: 'How AI Catches Fake Visa Documents | Detection Guide | CheckByAI',
      description: 'Understand how artificial intelligence detects forged visa documents through metadata forensics, pattern recognition, and document fingerprinting.',
    },
    '/cos-guide': {
      title: 'What Is a Certificate of Sponsorship? | Verification Guide | CheckByAI',
      description: 'Everything you need to know about UK Certificates of Sponsorship. How to spot a fake CoS, what to check, and how to verify yours is genuine.',
    },
    '/login': {
      title: 'Sign In | CheckByAI — Protect Your UK Visa',
      description: 'Sign in to manage your sponsor licence alerts and verify Certificates of Sponsorship.',
      robots: 'noindex, follow',
    },
    '/api-docs': {
      title: withBrand('API Documentation (Limited Pilot) | B2B Integration'),
      description: 'Public API in limited pilot: request access to integrate CoS verification into your immigration consultancy or HR platform. Intended REST contract with document analysis, webhooks, and enterprise features — approval required.',
    },
    '/check-fake-cos': {
      title: '5 Signs Your Certificate of Sponsorship Might Be Fake | CheckByAI',
      description: 'How to spot a fake UK Certificate of Sponsorship. Learn the 5 warning signs of a fraudulent CoS document and what to do if you suspect yours isn\'t genuine.',
    },
    '/what-to-do-fake-cos': {
      title: 'Bought a Fake CoS? Here\'s What To Do Next | CheckByAI',
      description: 'If you\'ve paid for a fake Certificate of Sponsorship, act fast. Step-by-step guide: report to Action Fraud, contact an immigration solicitor, and recover your money.',
    },
    '/about': {
      title: 'About CheckByAI | Our Mission to Stop Visa Fraud',
      description: 'CheckByAI was built to protect visa applicants and employers from fake Certificates of Sponsorship. Learn about our mission, technology, and commitment to data privacy.',
    },
  };

  const botPatterns = /bot|crawl|spider|slurp|Googlebot|Bingbot|GPTBot|PerplexityBot|facebookexternalhit|Twitterbot|LinkedInBot/i;
  const nonIndexableAppRoutes = new Set([
    '/history',
    '/submit',
    '/checkout/success',
    '/dashboard/sponsor',
    '/pro-dashboard',
  ]);

  const isKnownAppRoute = (reqPath: string, hasRouteMeta: boolean): boolean =>
    hasRouteMeta ||
    nonIndexableAppRoutes.has(reqPath) ||
    /^\/(?:admin|pro-dashboard)(?:\/|$)/.test(reqPath);

  const readFirstHtmlTemplate = (candidates: string[]): string | null => {
    for (const candidate of candidates) {
      const found = readHtmlTemplate(candidate);
      if (found) return found;
    }
    return null;
  };

  const shouldNoindexPath = (routePath: string): boolean => {
    if (seoMetaMap[routePath]) return seoMetaMap[routePath].robots?.startsWith('noindex') ?? false;
    if (routePath.startsWith('/api/') || routePath.includes('.')) return false;
    if (/^\/sponsor\/\d+(?:\/|$)/.test(routePath)) return false;
    return true;
  };

  // Public routes use their actual anonymous React build output for every
  // HTML client. Only the upload/login landing keeps a small public summary;
  // authenticated dashboards and account records are never prerendered.
  for (const routePath of new Set([...Object.keys(ROUTE_SSR_BODIES), ...PUBLIC_RENDER_ROUTES])) {
    app.get(routePath, async (req: any, res, next) => {
      try {
        if (process.env.NODE_ENV === 'development' || !wantsHtml(req)) return next();
        let html = readShellTemplate();
        if (!html) return next();
        const routeMeta = seoMetaMap[routePath];
        if (routeMeta) {
          html = rewriteRouteMeta(html, routePath, routeMeta);
        }
        // SEOHead renders shared JSON-LD builders into this same anonymous
        // React output. Keep those scripts beside the matching product/article
        // body for every HTML client, without a separate crawler schema map.
        let seoBody = (PUBLIC_RENDER_ROUTES as readonly string[]).includes(routePath)
          ? publicPageContent(routePath) : ROUTE_SSR_BODIES[routePath]();
        if (routePath === "/sponsors" || routePath === "/sponsor-changes") {
          const listing = await renderPublicListing(routePath, req.query);
          seoBody = seoBody.includes("</main>")
            ? seoBody.replace("</main>", () => `${listing}</main>`)
            : `${seoBody}${listing}`;
        }
        if (routePath === "/") html = renderLandingPage(undefined, html);
        html = html.replace(
          ROOT_INJECTION_REGEX,
          (_match: string, p1: string, p2: string) => `${p1}${seoBody}${p2}`,
        );
        sendHtmlPage(res, html);
      } catch (err) {
        logger.error({ err, routePath }, "Route SSR injection error:");
        res.status(503).set("Retry-After", "60").send("Page content is temporarily unavailable");
      }
    });
  }

  // ── Static guide pages for extensionless /guides/* URLs ────────────────
  // The guide articles ship as static HTML (client/public/guides/*.html) but
  // have no React route, so extensionless URLs fell through to the SPA
  // NotFound page. Serve the matching static file directly instead.
  const GUIDE_FILES = Object.fromEntries(
    STATIC_GUIDES.map(guide => [guide.path, `${guide.path.slice(1)}.html`]),
  );
  const GUIDE_DIRS = [
    path.resolve("dist/public"),
    path.resolve("client/public"),
  ];
  for (const [routePath, guideFile] of Object.entries(GUIDE_FILES)) {
    app.get(`${routePath}.html`, (_req, res) => res.redirect(301, routePath));
    app.get(routePath, (req: any, res, next) => {
      try {
        if (!wantsHtml(req)) return next();
        let html: string | null = null;
        for (const dir of GUIDE_DIRS) {
          html = readHtmlTemplate(path.join(dir, guideFile));
          if (html) break;
        }
        if (!html) return next();
        sendHtmlPage(res, html);
      } catch (err) {
        logger.error({ err, routePath }, "Guide static serve error:");
        next();
      }
    });
  }

  // Unknown paths must never become a successful SPA shell, for ANY user agent.
  app.use((req, res, next) => {
    // Vite's virtual module URLs are not application routes and often have no
    // extension. Let its development middleware handle them, not the 404 gate.
    if (process.env.NODE_ENV === "development" && req.path.startsWith("/@")) return next();
    if (req.path.startsWith("/api/") || req.path.includes(".") || isClientRoute(req.path)) return next();
    res.set("X-Robots-Tag", "noindex, follow");
    res.status(404).type("html").send('<!doctype html><html lang="en"><title>Page not found</title><h1>Page not found</h1><a href="/">Home</a></html>');
  });

  app.use((req, res, next) => {
    if (process.env.NODE_ENV === 'development') return next();
    const ua = req.headers['user-agent'] || '';
    if (!botPatterns.test(ua)) return next();

    // Resolve to the server-owned map key so the request path itself never reaches the rewritten HTML.
    const routeKey = Object.keys(seoMetaMap).find((key) => key === req.path);
    const routeMeta = routeKey === undefined ? undefined : seoMetaMap[routeKey];
    if (req.path.startsWith('/api/')) return next();

    const accept = req.headers['accept'] || '';
    if (!accept.includes('text/html')) return next();
    const noindex = shouldNoindexPath(req.path);
    if (!routeMeta && !noindex) return next();
    if (noindex && !isKnownAppRoute(req.path, routeMeta !== undefined)) {
      // Keep true 404s (including unknown sponsor IDs) flowing to the normal
      // not-found handler while still preventing the fallback shell from
      // being indexed if it returns HTML.
      res.set('X-Robots-Tag', 'noindex, follow');
      return next();
    }

    try {
      let html = readFirstHtmlTemplate(HTML_PATHS);
      if (!html) return next();
      // "/" must match what serveStatic sends everyone else: same landing body
      // and the single homepage-only Organization JSON-LD block.
      if (req.path === '/') html = renderLandingPage(undefined, html);
      if (routeKey !== undefined && routeMeta) html = rewriteRouteMeta(html, routeKey, routeMeta);
      if (noindex) {
        html = html.replace(
          /<meta name="robots" content="[^"]*"/i,
          `<meta name="robots" content="${escapeAttr(routeMeta?.robots ?? 'noindex, follow')}"`,
        );
      }

      res.set('Content-Type', 'text/html');
      res.send(html);
    } catch (err) {
      logger.error({ err }, 'Bot meta injection error:');
      next();
    }
  });
}
