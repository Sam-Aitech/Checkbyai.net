import { vi } from "vitest";

// Unit tests must never inherit live email credentials or the real admin address
// from the host workspace, or an unmocked code path will send real emails on
// every test run. Tests that exercise email delivery stub their own fake env vars
// and mock fetch/connectors explicitly.
delete process.env.RESEND_API_KEY;
delete process.env.BREVO_API_KEY;
delete process.env.SENDGRID_API_KEY;
delete process.env.ADMIN_EMAIL;

// Unit tests must not reach a real connector when a test removes direct keys.
// Transport-specific tests can provide their own explicit mock.
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    async proxy(): Promise<Response> {
      throw new Error("External connector access is disabled in unit tests");
    }
  },
}));
