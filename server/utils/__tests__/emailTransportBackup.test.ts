import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
const { proxy } = vi.hoisted(() => ({ proxy: vi.fn() }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class { proxy = proxy; },
}));
import { sendEmailRequest, sendResendRequest } from "../emailTransport";

const mail = { from: "CheckByAI <noreply@checkbyai.net>", to: ["buyer@example.com"], subject: "Verification", html: "<p>Code</p>" };
describe("Resend primary / Brevo quota backup", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("BREVO_API_KEY", "");
    vi.stubEnv("BREVO_SENDER_ID", "");
    proxy.mockReset();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("does not contact Brevo when Resend succeeds", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response('{"id":"resend-id"}', { status: 200 }));
    const r = await sendEmailRequest(mail);
    expect(r.ok).toBe(true);
    expect(proxy).not.toHaveBeenCalled();
  });
  it("sends through the attached Brevo connection after Resend rejects at quota", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response('{"name":"daily_quota_exceeded"}', { status: 429 }));
    proxy.mockResolvedValue(new Response('{"messageId":"brevo-id"}', { status: 201 }));
    const r = await sendEmailRequest(mail, "checkout/once/customer");
    expect(await r.json()).toMatchObject({ id: "brevo-id", provider: "brevo" });
    const [provider, path, options] = proxy.mock.calls[0];
    expect([provider, path]).toEqual(["brevo", "/smtp/email"]);
    const body = JSON.parse(options.body);
    expect(body.sender).toEqual({ name: "CheckByAI", email: "noreply@checkbyai.net" });
    expect(body.to).toEqual([{ email: "buyer@example.com" }]);
    expect(body.htmlContent).toBe(mail.html);
    expect(body.headers.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("keeps Brevo backup-only for validation errors, outages, and ambiguous timeouts", async () => {
    for (const status of [400, 500, 503]) {
      vi.spyOn(global, "fetch").mockResolvedValue(new Response("error", { status }));
      expect((await sendEmailRequest(mail)).status).toBe(status);
    }
    vi.spyOn(global, "fetch").mockRejectedValue(new Error("timeout"));
    await expect(sendEmailRequest(mail)).rejects.toThrow("timeout");
    expect(proxy).not.toHaveBeenCalled();
  });
  it("uses backup for a definite missing primary connection without making it primary", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    proxy.mockResolvedValueOnce(new Response("not connected", { status: 404 }))
      .mockResolvedValueOnce(new Response('{"messageId":"backup"}', { status: 201 }));
    expect((await sendEmailRequest(mail)).ok).toBe(true);
    expect(proxy.mock.calls.map(c => c[0])).toEqual(["resend", "brevo"]);
  });
  it("uses the existing Resend connector as primary when there is no direct key", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    proxy.mockResolvedValueOnce(new Response("limited", { status: 429 }))
      .mockResolvedValueOnce(new Response('{"messageId":"backup"}', { status: 201 }));
    await sendEmailRequest(mail);
    expect(proxy.mock.calls.map(c => c[0])).toEqual(["resend", "brevo"]);
  });
  it("does not forward primary credentials to Brevo", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("limited", { status: 429 }));
    proxy.mockResolvedValue(new Response('{"messageId":"backup"}', { status: 201 }));
    await sendEmailRequest(mail);
    expect(proxy.mock.calls[0][2].headers).not.toHaveProperty("Authorization");
  });
  it("preserves stable backup idempotency across retries", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("limited", { status: 429 }));
    proxy.mockImplementation(async () => new Response('{"messageId":"backup"}', { status: 201 }));
    await sendEmailRequest(mail, "stable");
    await sendEmailRequest(mail, "stable");
    expect(JSON.parse(proxy.mock.calls[0][2].body).headers.idempotencyKey)
      .toBe(JSON.parse(proxy.mock.calls[1][2].body).headers.idempotencyKey);
  });
  it("never uses a personal sender or sender-ID override for backup", async () => {
    vi.stubEnv("BREVO_SENDER_ID", "1");
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("limited", { status: 429 }));
    await expect(sendEmailRequest({ ...mail, from: "Personal <other@example.com>" }))
      .rejects.toThrow("must use checkbyai.net");
    expect(proxy).not.toHaveBeenCalled();
  });
  it("adapts consolidated email batches without exposing other recipients", async () => {
    const fetch = vi.spyOn(global, "fetch").mockResolvedValue(new Response("limited", { status: 429 }));
    proxy.mockResolvedValue(new Response('{"messageIds":["one","two"]}', { status: 201 }));
    const r = await sendResendRequest("/emails/batch", { method: "POST",
      body: JSON.stringify({ emails: [mail, { ...mail, to: ["second@example.com"] }] }) });
    expect(Array.isArray(JSON.parse(String(fetch.mock.calls[0][1]?.body)))).toBe(true);
    const versions = JSON.parse(proxy.mock.calls[0][2].body).messageVersions;
    expect(versions.map((v: any) => v.to.length)).toEqual([1, 1]);
    expect(await r.json()).toMatchObject({ data: [{ id: "one" }, { id: "two" }] });
  });
  it("retains rejected Brevo delivery as a failure, not a sent confirmation", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("limited", { status: 429 }));
    proxy.mockResolvedValue(new Response('{"code":"unauthorized"}', { status: 401 }));
    const r = await sendEmailRequest(mail);
    expect(r.ok).toBe(false);
    expect(r.status).toBe(401);
  });
});
