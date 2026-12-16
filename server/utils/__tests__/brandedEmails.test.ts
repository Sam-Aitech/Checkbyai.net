import { describe, expect, it } from "vitest";
import {
  buildAdminPendingReviewEmail,
  buildPurchaseReceiptEmail,
  buildResultReadyEmail,
  renderBrandedEmail,
} from "../brandedEmails";

describe("renderBrandedEmail", () => {
  it("escapes the title, hero and button label and keeps attributes unbreakable", () => {
    const html = renderBrandedEmail({
      tone: "info",
      preheader: "<b>x</b>",
      title: "<script>alert(1)</script>",
      hero: "A & B",
      bodyHtml: "<p>ok</p>",
      cta: { label: "<i>go</i>", url: 'https://x.test/?a="><script>1</script>' },
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("A &amp; B");
    expect(html).not.toContain('href="https://x.test/?a="');
  });

  it("is a single phone-width column with a large tap target", () => {
    const html = renderBrandedEmail({ tone: "success", preheader: "p", title: "t", bodyHtml: "b", cta: { label: "Go", url: "https://x.test" } });
    expect(html).toContain("max-width:600px");
    expect(html).toContain("padding:14px 28px");
  });
});

describe("buildPurchaseReceiptEmail", () => {
  it("states what was paid for, the credits added and links the invoice", () => {
    const { subject, html } = buildPurchaseReceiptEmail({
      planName: "CoS Check Starter",
      amountText: "£24.99",
      creditsAdded: 50,
      creditBalance: 50,
      includes: ["50 CoS checks"],
      invoiceUrl: "https://invoice.stripe.com/i/abc",
      ctaUrl: "https://checkbyai.net/verify",
    });
    expect(subject).toContain("Payment received");
    expect(html).toContain("£24.99");
    expect(html).toContain("Checks added");
    expect(html).toContain("https://invoice.stripe.com/i/abc");
    expect(html).toContain("Start a check");
  });

  it("omits credit rows for non-credit plans", () => {
    const { html } = buildPurchaseReceiptEmail({ planName: "Alert Pass", includes: [], ctaUrl: "https://x.test" });
    expect(html).not.toContain("Checks added");
  });
});

describe("buildResultReadyEmail / buildAdminPendingReviewEmail", () => {
  it("renders the verdict as the hero and flags a correction", () => {
    const first = buildResultReadyEmail({ verdict: "genuine" });
    expect(first.subject).toContain("Genuine");
    const fix = buildResultReadyEmail({ verdict: "fake", isCorrection: true });
    expect(fix.subject).toContain("Updated result");
    expect(fix.html).toContain("replaces an earlier result");
  });

  it("gives the admin everything needed to pick the item up", () => {
    const { subject, html } = buildAdminPendingReviewEmail({
      verificationId: 42,
      userEmail: "u@example.com",
      tier: "single",
      reason: "Suspicious result",
      documentHash: "abcdef0123456789abcdef",
    });
    expect(subject).toContain("#42");
    expect(html).toContain("u@example.com");
    expect(html).toContain("abcdef0123456789");
    expect(html).toContain("Open review queue");
  });
});
