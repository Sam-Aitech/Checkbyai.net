import { test, expect } from "@playwright/test";

// A customer only ever sees a verdict (or a "please wait" state), one sentence and one action,
// on a phone-sized screen. The API is mocked so this checks the page, not the engine.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const states = {
  genuine: {
    heading: "Genuine",
    viewer: { status: "ready", verificationId: 1, receiptId: "CBA-AAAA1111-BBBB2222", verdict: "genuine", message: "No signs of tampering were found in this file.", needsMoreInfo: false, allChecksPassed: true },
    extra: /All security checks passed/,
  },
  fake: {
    heading: "Fake",
    viewer: { status: "ready", verificationId: 2, receiptId: "CBA-CCCC3333-DDDD4444", verdict: "fake", message: "This document failed critical checks.", needsMoreInfo: false },
  },
  pending: {
    heading: "Checking with the company",
    viewer: { status: "pending", verificationId: 3, receiptId: "CBA-EEEE5555-FFFF6666", verdict: null, message: "Please wait. We are checking this with the company and other data.", needsMoreInfo: false },
  },
  alreadyViewed: {
    heading: "Result already shown",
    viewer: { status: "already_viewed", verificationId: 5, receiptId: "CBA-9999AAAA-8888BBBB", verdict: null, message: "This single-check result has already been shown.", needsMoreInfo: false },
  },
} as const;

for (const [name, state] of Object.entries(states)) {
  test(`phone: ${name} result is one simple, tappable card`, async ({ page }) => {
    await page.route("**/api/**", (route) => {
      const url = route.request().url();
      const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (url.includes("/api/auth/user")) {
        return json({ id: "u1", email: "u@example.com", role: "user", credits: 50, subscriptionStatus: "free", authProvider: "email" });
      }
      if (url.endsWith("/api/verify") && route.request().method() === "POST") {
        return json({ success: true, data: { id: state.viewer.verificationId, receiptId: state.viewer.receiptId, documentHash: "abc", verification: state.viewer } });
      }
      return json({ success: true, data: {} });
    });

    await page.goto("/dashboard");
    await page.getByRole("button", { name: /Verify UK CoS Now/i }).first().click();
    await page.setInputFiles("#file-upload-simple", {
      name: "cos.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"),
    });

    const card = page.locator('section[aria-live="polite"]');
    await expect(card.getByRole("heading", { level: 2 })).toHaveText(state.heading);
    if ("extra" in state) await expect(card).toContainText(state.extra);

    // No confidence figure, and nothing wider than the screen.
    await expect(card).not.toContainText(/confidence|\d+\s?%|\bof\s+\d+\b/i);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // The one action is a full-width, thumb-sized button.
    const box = await card.getByRole("button", { name: "Check another document" }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });
}
