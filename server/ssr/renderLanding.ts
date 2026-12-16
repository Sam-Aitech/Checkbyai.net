import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildOrganizationJsonLd } from "@shared/seo";
import { HOME_H1, HOME_SEO_PARAGRAPH } from "@shared/homeCopy";
import { toSafeJsonLd } from "../utils/sponsorSeoHtml";
import { publicPageContent } from "./publicPageContent";
import { buildHomeSchema } from "@shared/homeSchema";
import { serializeJsonLd } from "@shared/structuredData";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SSR_MARKER = "<!--SSR-->";
const SSR_END_MARKER = "<!--/SSR-->";

// Visually-hidden ("sr-only") pattern: zero visual footprint (0x0, clipped,
// no layout box), so crawlers/no-JS clients still get real semantic content
// and links, but there is no second, differently-styled page rendered before
// React mounts. This intentionally does NOT try to visually reproduce the
// live homepage design — see CLAUDE.md P0: two competing hand-styled designs
// (this vs. the React <Home>/<HeroSection>) was the defect. A visible design
// would drift from the real one over time and reintroduce that same flash on
// every future homepage redesign; an invisible one physically can't.
const SSR_HIDDEN_STYLE =
  "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;";

function landingHTML(): string {
  return `
<div class="ssr-landing" style="${SSR_HIDDEN_STYLE}">
  <h1>${HOME_H1}</h1>
  <p>${HOME_SEO_PARAGRAPH}</p>
  <nav aria-label="Primary">
    <a href="/sponsor-monitor">Sponsor Monitor</a>
    <a href="/sponsors">Browse the UK Sponsor Register</a>
    <a href="/dashboard">Verify a Certificate of Sponsorship</a>
    <a href="/pricing">Pricing</a>
    <a href="/login">Sign In</a>
  </nav>
</div>
`.trim();
}

const ORG_JSONLD_ID = "org-jsonld";

/**
 * Adds the one homepage-only Organization JSON-LD block just before </head>.
 * Idempotent: a template that already carries the block is returned unchanged,
 * so the non-bot and crawler paths for "/" can both call it safely.
 */
export function injectOrganizationJsonLd(html: string): string {
  if (html.includes(`id="${ORG_JSONLD_ID}"`)) return html;
  const block = `<script type="application/ld+json" id="${ORG_JSONLD_ID}">${toSafeJsonLd(buildOrganizationJsonLd())}</script>\n`;
  // Replacer function: JSON may contain "$" sequences that String.replace would interpret.
  return html.replace("</head>", () => `${block}</head>`);
}

export function renderLandingPage(templatePath?: string, preloadedTemplate?: string): string {
  let template: string;

  if (preloadedTemplate === undefined) {
    const resolvedPath = templatePath ?? path.resolve(__dirname, "..", "..", "client", "index.html");
    try {
      template = fs.readFileSync(resolvedPath, "utf-8");
    } catch {
      throw new Error(
        `Could not read template at ${resolvedPath}. Make sure the file exists.`
      );
    }
  } else {
    template = preloadedTemplate;
  }

  const rootContent = process.env.NODE_ENV === "production" ? publicPageContent("/") : landingHTML();

  const startIdx = template.indexOf(SSR_MARKER);
  const endIdx = template.indexOf(SSR_END_MARKER);

  if (startIdx === -1 || endIdx === -1) {
    throw new Error("SSR markers not found in template. Ensure <!--SSR--> and <!--/SSR--> are present in index.html.");
  }

  const prefix = template.slice(0, startIdx + SSR_MARKER.length);
  const suffix = template.slice(endIdx);

  const html = injectOrganizationJsonLd(`${prefix}\n${rootContent}\n${suffix}`);
  if (html.includes('id="home-app-jsonld"')) return html;
  return html.replace("</head>", () =>
    `<script type="application/ld+json" id="home-app-jsonld">${serializeJsonLd(buildHomeSchema())}</script>\n</head>`);
}
