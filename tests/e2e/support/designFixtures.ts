import type { Page } from "@playwright/test";
import { mockApi } from "./mobileAudit";

// Per-spec data for the redesigned public pages. These are route overrides layered on top of
// mockApi (Playwright runs the most recently registered matching route first), so the shared mock
// and the specs that rely on its empty defaults are left alone.

const TODAY = new Date().toISOString().slice(0, 10);

export const SEARCH_INDEX = [
  { id: 1, n: "Acme Care Ltd", c: "Leeds", r: "Health and Care", t: "A rating", s: "ACTIVE" },
  { id: 2, n: "Acme Logistics Group", c: "Hull", r: "Skilled Worker", t: "B rating", s: "ACTIVE" },
  { id: 3, n: "Acme Foods", c: "York", r: "Skilled Worker", t: "A rating", s: "NEWLY_GRANTED" },
];

export async function mockPublicData(page: Page): Promise<void> {
  await mockApi(page);
  const json = (route: import("@playwright/test").Route, data: unknown) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });

  await page.route("**/api/sponsors/nightly-stats", (r) =>
    json(r, { totalActive: 124318, lastRunDate: TODAY, digestDate: TODAY, isDigestCurrent: true, addedCount: 41, removedCount: 7, changesCount: 12, revokedLast12Months: 1043, staleDays: 0 }),
  );
  await page.route("**/api/sponsors/latest-change", (r) =>
    json(r, { changeType: "REMOVED_REVOKED", previousValue: null, newValue: null, detectedAt: new Date().toISOString(), companyName: "Northgate Care Services Ltd", companyId: 8812 }),
  );
  await page.route("**/api/sponsors/recently-revoked", (r) =>
    json(r, [
      { id: 11, currentName: "Northgate Care Services Ltd", townCity: "Leeds", route: "Skilled Worker", removedAt: new Date(Date.now() - 2 * 86400000).toISOString() },
      { id: 12, currentName: "Harbour Logistics UK Ltd", townCity: "Hull", route: "Skilled Worker", removedAt: new Date(Date.now() - 20 * 86400000).toISOString() },
    ]),
  );
  // The index route answers with a bare array; the page must also cope with the envelope.
  await page.route("**/api/sponsors/search-index.json", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(SEARCH_INDEX) }),
  );
}

/** Text elements inside `selector` whose colour is under `min`:1 against their effective background. */
export function lowContrastText(page: Page, selector: string, min = 4.5): Promise<string[]> {
  return page.evaluate(
    ({ selector, min }) => {
      const parse = (value: string): [number, number, number, number] | null => {
        const m = value.match(/rgba?\(([^)]+)\)/);
        if (!m) return null;
        const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
        return [p[0], p[1], p[2], p[3] ?? 1];
      };
      const lum = ([r, g, b]: number[]) => {
        const c = [r, g, b].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      };
      const backgroundOf = (el: Element): number[] => {
        for (let n: Element | null = el; n; n = n.parentElement) {
          const bg = parse(getComputedStyle(n).backgroundColor);
          if (bg && bg[3] === 1) return bg;
        }
        return [255, 255, 255];
      };
      const bad: string[] = [];
      for (const root of Array.from(document.querySelectorAll(selector))) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
          const text = (t.textContent ?? "").trim();
          const el = t.parentElement;
          if (!text || !el || getComputedStyle(el).visibility === "hidden" || el.closest(".sr-only")) continue;
          const fg = parse(getComputedStyle(el).color);
          if (!fg) continue;
          const bg = backgroundOf(el);
          const [a, b] = [lum(fg), lum(bg)];
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < min) bad.push(`${ratio.toFixed(2)}:1 "${text.slice(0, 40)}"`);
        }
      }
      return bad;
    },
    { selector, min },
  );
}
