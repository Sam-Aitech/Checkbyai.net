import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";

function readClient(rel: string): string {
  return fs.readFileSync(path.resolve(import.meta.dirname, "../../../client/src", rel), "utf-8");
}

describe("Customer-facing copy safety (static)", () => {
  it("presents API access as limited pilot, never as shipped self-serve", () => {
    const cosPricing = readClient("pages/CosPricing.tsx");
    expect(cosPricing).toContain("limited pilot");
    expect(cosPricing).not.toContain("CSV upload and API access");

    const apiDocs = readClient("pages/ApiDocs.tsx");
    expect(apiDocs).toContain("Limited Pilot");
    expect(apiDocs).toContain("approval required");
  });

  it("routes high-intent CoS CTAs to /cos-pricing, not hidden beta gates", () => {
    for (const file of ["pages/WhatToDoFakeCoS.tsx", "pages/AIGuide.tsx", "pages/Technology.tsx"]) {
      const src = readClient(file);
      expect(src).toContain('href="/cos-pricing"');
    }
    const whatToDo = readClient("pages/WhatToDoFakeCoS.tsx");
    expect(whatToDo).not.toContain('href="/dashboard"');
  });

  it("preserves digest timing language and canonical sponsor counts", () => {
    const hero = readClient("components/HeroSection.tsx");
    expect(hero).not.toContain("Get instant WhatsApp or email alerts when any sponsor revokes");
    expect(hero).toContain("124,000+");

    const dir = readClient("pages/SponsorDirectory.tsx");
    expect(dir).toContain("124,000+");
    expect(dir).not.toContain("80,000+");
  });

  it("keeps sponsor watch return-URL preservation intact", () => {
    const monitor = readClient("pages/SponsorMonitor.tsx");
    expect(monitor).toContain("/login?redirect=");
    expect(monitor).toContain("addWatch=1");
  });

  it("uses neutral GOV.UK revocation wording on all customer-facing pages", () => {
    for (const file of ["pages/SponsorDetail.tsx", "pages/SponsorMonitor.tsx"]) {
      const src = readClient(file);
      expect(src).toContain("Check current GOV.UK guidance");
      expect(src).not.toContain("60-day window");
      expect(src).not.toContain("typically have 60 days");
    }
    expect(readClient("pages/SponsorDetail.tsx")).not.toContain("/single-check");
    expect(readClient("pages/SponsorDetail.tsx")).not.toContain("/guides/");
  });

  it("keeps Technology claims pilot-qualified without definitive/SLA overclaims", () => {
    const src = readClient("pages/Technology.tsx");
    expect(src).toContain("limited pilot");
    expect(src).not.toContain("available via a RESTful API");
    expect(src).not.toContain("definitive assessments");
    expect(src).not.toContain("99.99%");
    expect(src).not.toContain("10,000+");
    expect(src).not.toContain("industry-leading accuracy");
    expect(src).not.toContain("escalated to qualified immigration professionals");
    expect(src).not.toContain("never interrupted");
    expect(src).not.toContain("no single point of failure");
    expect(src).not.toContain("Automatic Failover");
  });

  it("uses current GOV.UK civil-penalty figures in the employer guide", () => {
    const guide = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../../client/public/guides/employers-guide-fake-cos.html"),
      "utf-8",
    );
    expect(guide).toContain("£60,000");
    expect(guide).not.toContain("up to £20,000 per illegal worker");
  });

  it("frames CoS SEO metadata as technical risk analysis, not genuineness verdicts", () => {
    const dashboard = readClient("pages/dashboard.tsx");
    expect(dashboard).toContain("technical risk analysis");
    expect(dashboard).toContain("Not a genuineness verdict");
    expect(dashboard).not.toContain("find out if it's genuine in under 60 seconds");
    const cosPricing = readClient("pages/CosPricing.tsx");
    expect(cosPricing).toContain("Not a genuineness verdict");
    expect(cosPricing).not.toContain("Verify Your CoS is Genuine");
  });

  it("uses neutral notification language in the hero H1", () => {
    const hero = readClient("components/HeroSection.tsx");
    expect(hero).toContain("Get notified when your sponsor's licence changes");
    expect(hero).not.toContain("the night your sponsor's licence changes");
  });
});

// What the COS pages promise must match what the product does. These promises drifted once
// (gates offered "detailed findings" and 24-hour approval; pricing offered a "detailed check
// report" no plan has), which is exactly what disappoints a first-time buyer. Customers get a
// clear verdict, team review of unclear documents by email, and access as soon as payment clears.
describe("COS promise matches the product (static)", () => {
  const files = ["components/COSDashboard.tsx", "pages/CosPricing.tsx"] as const;

  it.each([
    ["detailed findings", "customers get a verdict, not a findings report"],
    ["approved within 24 hours", "paid access is instant, not approved later"],
    ["detailed check report", "no plan includes a report, and listing it hints at an upsell"],
    ["instant results", "unclear documents wait for the team"],
    ["get verification in seconds", "unclear documents wait for the team"],
    ["expert human review included", "every plan now has team review of unclear documents"],
    ["instant access", "access starts when payment is confirmed"],
  ])("never says %s (%s)", (phrase) => {
    for (const file of files) {
      expect(readClient(file).toLowerCase(), `${file} contains "${phrase}"`).not.toContain(phrase);
    }
  });

  it("tells visitors and unpaid users what really happens, from one shared copy module", () => {
    const copy = readClient("lib/cosCopy.ts");
    expect(copy).toContain("as soon as your payment is confirmed");
    expect(copy).toContain("clear Genuine or Fake result");
    expect(copy).toContain("our team");
    const dashboard = readClient("components/COSDashboard.tsx");
    expect(dashboard).toContain("@/lib/cosCopy");
    for (const name of ["COS_CLEAR_RESULT", "COS_UNCLEAR_REVIEWED", "COS_ACCESS_STARTS"]) {
      expect(dashboard).toContain(name);
    }
  });

  it("describes speed honestly: clear results are quick, unclear ones go to the team", () => {
    const pricing = readClient("pages/CosPricing.tsx");
    expect(pricing).toContain("Fast Results");
    expect(pricing).toContain("emails you the answer");
  });

  it("does not label the contact-sales plan 'one-time'", () => {
    const pricing = readClient("pages/CosPricing.tsx");
    expect(pricing).toContain("plan.contactSales ? ''");
    expect(pricing).not.toContain("{plan.period || ' one-time'}");
  });
});

// The same promises on the static public pages (served as-is, indexed by search engines). They
// must not offer a report, describe how the checks work, or claim inputs the product lacks.
describe("COS promise on static public pages", () => {
  const pages = ["cos-check-ai.html", "cos-guide.html", "guides/what-to-do-fake-cos.html", "guides/how-to-check-cos-genuine.html"] as const;
  const readPublic = (rel: string) => fs.readFileSync(path.resolve(import.meta.dirname, "../../../client/public", rel), "utf-8");

  it.each([
    "detailed report",
    "instant results",
    "analyzes metadata",
    "examines document metadata",
    "metadata, structure",
    "date formats, job titles",
    "enter your cos reference number",
    "confidence score",
  ])("never says '%s'", (phrase) => {
    for (const page of pages) {
      expect(readPublic(page).toLowerCase(), `${page} contains "${phrase}"`).not.toContain(phrase);
    }
  });

  it("tells readers the real flow: upload a PDF, clear Genuine or Fake result, team review emailed when unclear", () => {
    for (const page of ["cos-check-ai.html", "cos-guide.html"]) {
      const html = readPublic(page);
      expect(html, page).toContain("Genuine or Fake");
      expect(html, page).toContain("our team");
    }
  });
});
