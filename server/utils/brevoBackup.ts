import { ReplitConnectors } from "@replit/connectors-sdk";
import { createHash, randomUUID } from "node:crypto";

const connectors = new ReplitConnectors();
export type Mail = { from: string; to: string[]; subject: string; html: string };
type BrevoResult = { code?: string; message?: string; messageId?: string; messageIds?: string[] };

// `[^<]*` cannot overlap the `<` that follows, so this matches in linear time (the previous
// `.*?\s*` pair backtracked quadratically on long input with no closing `>`).
export function sender(from: string): { email: string; name?: string } {
  const match = /^([^<]*)<([^<>]+)>$/.exec(from);
  const value = match ? { name: match[1].trim(), email: match[2].trim() } : { email: from.trim() };
  if (!/^[^\s@]+@checkbyai\.net$/i.test(value.email)) {
    throw new Error("Brevo backup sender must use checkbyai.net");
  }
  return value;
}

// Brevo requires a UUID and retains idempotency keys for a limited window.
// Stable billing keys also remain protected by the durable purchase/email ledger.
function uuidFor(key?: string): string {
  if (!key) return randomUUID();
  const h = createHash("sha256").update(`brevo-backup:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function sendBrevoBackup(mails: Mail[], batch: boolean, key?: string): Promise<Response> {
  if (!mails.length || mails.some(m => !m.from || !m.to?.length || !m.subject || !m.html)) {
    throw new Error("Invalid backup email payload");
  }
  if (mails.some(m => m.from !== mails[0].from)) throw new Error("Backup batch must have one sender");
  const recipients = (m: Mail) => m.to.map(email => ({ email }));
  const payload = {
    sender: sender(mails[0].from),
    subject: mails[0].subject,
    htmlContent: mails[0].html,
    headers: { idempotencyKey: uuidFor(key) },
    ...(batch ? { messageVersions: mails.map(m => ({
      to: recipients(m), subject: m.subject, htmlContent: m.html,
    })) } : { to: recipients(mails[0]) }),
  };
  const body = JSON.stringify(payload);
  const response = process.env.BREVO_API_KEY
    ? await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST", headers: { "Content-Type": "application/json", "api-key": process.env.BREVO_API_KEY },
      body, signal: AbortSignal.timeout(20_000),
    })
    : await connectors.proxy("brevo", "/smtp/email", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
  const text = await response.text();
  let data: BrevoResult;
  try { data = JSON.parse(text) as BrevoResult; } catch { data = {}; }
  const deduplicated = response.status === 400 && data.code === "duplicate_parameter"
    && /idempotency/i.test(data.message ?? "");
  const headers = { "Content-Type": "application/json", "X-Email-Provider": "brevo" };
  if (!response.ok && !deduplicated) {
    return new Response(text, { status: response.status, headers });
  }
  // Existing callers use Resend's response shape; preserve their delivery tracking.
  return new Response(JSON.stringify(batch
    ? { data: mails.map((_, i) => ({ id: data.messageIds?.at(i) ?? (mails.length === 1 ? data.messageId : null) })),
      deduplicated, provider: "brevo" }
    : { id: data.messageId ?? null, deduplicated, provider: "brevo" }), { status: 200, headers });
}
