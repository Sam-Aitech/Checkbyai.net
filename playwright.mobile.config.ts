import { defineConfig } from "@playwright/test";

// Runs the mobile specs (mobile-audit, mobile-cos-result, cos-first-purchase in tests/e2e) against a local Vite
// dev server. The spec mocks the API, so it needs no backend, database, login
// or deployed site, and CI can run it on every pull request.
//   npm run test:e2e:mobile
const port = process.env.MOBILE_AUDIT_PORT ?? "5173";
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["mobile-audit.spec.ts", "mobile-cos-result.spec.ts", "cos-first-purchase.spec.ts", "home.design.ts", "pricing.design.ts", "login.design.ts"],
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: process.env.CI ? 1 : 0,
  // The dev server compiles on first request, so the first page loads slowly on a cold runner.
  timeout: 60_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    // Optional: point at an already-installed Chromium instead of Playwright's own download.
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined },
  },
  webServer: {
    // CI serves a production build: the dev server compiles ~4,200 modules on demand, which
    // made every cold run about a minute slower. Local runs keep the dev server for fast edits.
    command: process.env.CI
      ? `npx vite build && npx vite preview --port ${port} --host 127.0.0.1 --strictPort`
      : `npx vite --port ${port} --host 127.0.0.1 --strictPort`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { NODE_ENV: process.env.CI ? "production" : "development" },
  },
});
