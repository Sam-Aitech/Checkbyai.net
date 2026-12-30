import { test, expect } from "@playwright/test";
import { horizontalOverflow } from "./support/mobileAudit";
import { SEARCH_INDEX, lowContrastText, mockPublicData } from "./support/designFixtures";

// Design checks for the public home page. Named .design.ts (not .spec.ts) and listed in
// playwright.mobile.config.ts, so the main config, which CI points at a deployed build, never
// collects it. The API is mocked, so this checks what the page does, not the backend.

const VIEWPORTS = [
  { name: "desktop 1440", viewport: { width: 1440, height: 900 } },
  { name: "phone 390", viewport: { width: 390, height: 844 } },
];

for (const { name, viewport } of VIEWPORTS) {
  test.describe(name, () => {
    test.use({ viewport });

    test.beforeEach(async ({ page }) => {
      await mockPublicData(page);
      await page.goto("/");
      await expect(page.locator("#hero-sponsor-search")).toBeVisible();
    });

    test("one h1 and no skipped heading levels", async ({ page }) => {
      const levels = await page.evaluate(() =>
        Array.from(document.querySelectorAll("main h1, main h2, main h3, main h4, footer h2")).map((h) => Number(h.tagName[1])),
      );
      expect(levels.filter((l) => l === 1)).toHaveLength(1);
      levels.forEach((level, i) => {
        if (i > 0) expect(level, `heading ${i} jumps from h${levels[i - 1]} to h${level}`).toBeLessThanOrEqual(levels[i - 1] + 1);
      });
    });

    test("hero and footer text is readable on its solid background", async ({ page }) => {
      await expect(page.locator("#hero-sponsor-search")).toBeVisible();
      expect(await lowContrastText(page, "main section:first-of-type, footer")).toEqual([]);
    });

    test("the hero and footer backgrounds are flat, not gradients", async ({ page }) => {
      const images = await page.evaluate(() =>
        ["main section:first-of-type", "footer"].map((s) => getComputedStyle(document.querySelector(s)!).backgroundImage),
      );
      expect(images).toEqual(["none", "none"]);
    });

    test("no decorative animation runs forever", async ({ page }) => {
      await page.waitForTimeout(500);
      const infinite = await page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => (a.effect as KeyframeEffect | null)?.getTiming().iterations === Infinity)
          .map((a) => (a.effect as KeyframeEffect).target?.tagName),
      );
      expect(infinite).toEqual([]);
    });

    test("body text is set in Public Sans", async ({ page }) => {
      await page.evaluate(() => document.fonts.ready);
      const stack = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
      expect(stack.startsWith('"Public Sans Variable"')).toBe(true);
      expect(await page.evaluate(() => document.fonts.check('16px "Public Sans Variable"'))).toBe(true);
    });

    test("no sideways scroll", async ({ page }) => {
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("search", () => {
  test.beforeEach(async ({ page }) => {
    await mockPublicData(page);
  });

  test("typing shows matches with a status label, and Monitor opens the alert flow", async ({ page }) => {
    await page.goto("/");
    await page.locator("#hero-sponsor-search").fill("acme");
    await expect(page.getByText("3 matches for “acme”")).toBeVisible();
    await expect(page.getByText("Active").first()).toBeVisible();
    await expect(page.getByText("New", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Monitor Acme Care Ltd for licence changes" }).click();
    await expect(page).toHaveURL(/\/sponsor-monitor\?q=Acme%20Care%20Ltd&alert=1/);
  });

  test("a name that is not on the register offers to alert anyway", async ({ page }) => {
    await page.goto("/");
    await page.locator("#hero-sponsor-search").fill("zzzz nothing");
    await expect(page.getByText("No sponsors found for “zzzz nothing”")).toBeVisible();
    await expect(page.getByRole("button", { name: /Alert me about/ })).toBeVisible();
  });

  for (const { term, expected } of [
    { term: "acme", expected: "3 matches for “acme”" },
    { term: "zzzz nothing", expected: "No sponsors found for “zzzz nothing”" },
  ]) {
    test(`typing "${term}" before the register index arrives still shows results once it does`, async ({ page }) => {
      let release = () => {};
      const typed = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/api/sponsors/search-index.json", async (route) => {
        await typed;
        await route.fulfill({ json: SEARCH_INDEX });
      });
      await page.goto("/");
      await page.locator("#hero-sponsor-search").fill(term);
      release();
      await expect(page.getByText(expected)).toBeVisible();
    });
  }

  test("a failed register index falls back to server search instead of reporting no sponsors", async ({ page }) => {
    await page.route("**/api/sponsors/search-index.json", (route) =>
      route.fulfill({ status: 503, json: { success: false, error: "unavailable" } }),
    );
    await page.route("**/api/sponsors/free-search?*", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: { results: [{ id: 1, fingerprint: "1", organisationName: "Acme Care Ltd", townCity: "Leeds", typeRating: "A rating", route: "Skilled Worker", status: "ACTIVE", matchScore: 100, grantedAt: null, isNew: false }] },
        },
      }),
    );
    const failed = page.waitForResponse("**/api/sponsors/search-index.json");
    await page.goto("/");
    await failed;
    await page.locator("#hero-sponsor-search").fill("acme");
    await page.locator("#hero-sponsor-search").press("Enter");
    await expect(page.getByText("1 match for “acme”")).toBeVisible();
    await expect(page.getByText(/No sponsors found/)).toHaveCount(0);
  });

  test("/?search=1 lands with the field focused", async ({ page }) => {
    await page.goto("/?search=1");
    await expect(page.locator("#hero-sponsor-search")).toBeFocused();
  });
});

test("the footer legal block states the real support address", async ({ page }) => {
  await mockPublicData(page);
  await page.goto("/");
  await expect(page.locator("footer a[href='mailto:support@checkbyai.net']")).toBeVisible();
  await expect(page.locator("footer")).not.toContainText("admin portal");
});

test("negative control: the contrast check does flag low-contrast text", async ({ page }) => {
  await mockPublicData(page);
  await page.goto("/");
  await expect(page.locator("#hero-sponsor-search")).toBeVisible();
  await page.evaluate(() => {
    const el = document.createElement("p");
    el.id = "contrast-probe";
    el.textContent = "pale grey on white";
    el.setAttribute("style", "color:#ccc;background:#fff");
    document.body.appendChild(el);
  });
  const bad = await lowContrastText(page, "#contrast-probe");
  expect(bad).toHaveLength(1);
  expect(bad[0]).toContain("pale grey on white");
});
