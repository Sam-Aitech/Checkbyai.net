import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { unwrapApiEnvelope } from "@/lib/apiEnvelope";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

interface Payment {
  sessionId: string; email: string | null; packageType: string | null;
  amountTotal: number | null; currency: string; purchasedAt: string;
  fulfillmentStatus: "fulfilled" | "ready" | "unmatched" | "blocked";
  credits: number | null; reason: string | null; notificationStatus: string; canLinkAccount?: boolean;
  checks?: { total: number; latest: CheckSummary[] } | null;
}
interface CheckSummary { id: number; verifiedAt: string; status: string; customerNote: string | null }
interface Data {
  payments: Payment[]; webhookConfigured: boolean; emailConfigured: boolean;
  adminEmailConfigured: boolean; stripePublicKeyConfigured: boolean;
}
const readable = (value: string) => value.replace(/_/g, " ");
const amount = (p: Payment) => p.amountTotal === null ? "Unavailable" :
  new Intl.NumberFormat("en-GB", { style: "currency", currency: p.currency.toUpperCase() }).format(p.amountTotal / 100);

const statusClass = (status: string) =>
  status === "fake" ? "text-destructive" : status === "genuine" ? "text-success" : "text-warning";

/** What the buyer has done with a CoS purchase, plus a note box the customer reads in their account. */
function BuyerChecks({ checks, onSaved }: { checks: NonNullable<Payment["checks"]>; onSaved: () => Promise<void> }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  if (checks.total === 0) return <p className="text-xs text-muted-foreground max-w-xs">No checks uploaded yet. The customer has not used this purchase.</p>;
  const save = async (id: number) => {
    setSaving(true); setFeedback("");
    try {
      const response = await apiRequest("PATCH", `/api/admin/verifications/${id}/customer-note`, { customerNote: text, notify });
      const body = await response.json();
      setFeedback(body.emailed ? "Note saved and emailed." : "Note saved. The customer will see it in their history.");
      setOpenId(null);
      await onSaved();
    } catch { setFeedback("The note could not be saved. Try again."); }
    finally { setSaving(false); }
  };
  return <div className="space-y-2 text-xs max-w-sm">
    <div className="text-muted-foreground">{checks.total} check{checks.total === 1 ? "" : "s"} run{checks.total > 3 ? " (latest 3 shown)" : ""}</div>
    {checks.latest.map(c => <div key={c.id} className="rounded-md border p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>#{c.id} <span className={`font-medium capitalize ${statusClass(c.status)}`}>{c.status}</span> · {new Date(c.verifiedAt).toLocaleDateString("en-GB")}</span>
        {openId !== c.id && <Button variant="outline" size="sm" onClick={() => { setOpenId(c.id); setText(c.customerNote ?? ""); setFeedback(""); }}>
          {c.customerNote ? "Edit note" : "Add note"}</Button>}
      </div>
      {c.customerNote && openId !== c.id && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">Note: {c.customerNote}</p>}
      {openId === c.id && <div className="mt-2 space-y-2">
        <textarea className="w-full rounded-md border bg-background p-2 text-xs" rows={3} maxLength={1000} value={text}
          onChange={e => setText(e.target.value)} aria-label={`Note to the customer for check ${c.id}`}
          placeholder="Note the customer will read in their account history" />
        <label className="flex items-center gap-2"><input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} />Also email this note to the customer</label>
        <div className="flex gap-2">
          <Button size="sm" disabled={saving} onClick={() => void save(c.id)}>Save note</Button>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => setOpenId(null)}>Cancel</Button>
        </div>
      </div>}
    </div>)}
    {feedback && <p role="status">{feedback}</p>}
  </div>;
}

export default function BillingPaymentsPanel({ onRecovered }: { onRecovered?: () => void | Promise<void> }) {
  const queryClient = useQueryClient();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [linkEmails, setLinkEmails] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await apiRequest("GET", "/api/admin/billing/payments");
      const result = unwrapApiEnvelope<Data>(await response.json());
      if (!Array.isArray(result?.payments)) throw new Error("Invalid response");
      setData(result);
      setError("");
    } catch {
      setError("Payment records could not be loaded. Refresh to try again.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const action = async (kind: "recover" | "retry-notifications" | "configure-webhook", payment?: Payment, linkEmail?: string) => {
    if (busy) return;
    if (kind === "recover" && (!payment || (linkEmail ? !payment.canLinkAccount : payment.fulfillmentStatus !== "ready"))) return;
    if (linkEmail && !window.confirm(
      `Give this ${amount(payment!)} ${readable(payment!.packageType ?? "package")} purchase to the account ${linkEmail}? ` +
      `Stripe could not match it automatically, so you are choosing the owner. Access is granted once and recorded in the audit log.`,
    )) return;
    if (kind === "retry-notifications" && payment?.fulfillmentStatus !== "fulfilled") return;
    if (kind === "recover" && !linkEmail && !window.confirm(
      `Restore the paid ${readable(payment!.packageType ?? "package")} purchase for ${payment!.email ?? "this account"}? ` +
      `This grants its purchased access once, retries confirmations, and does not charge the customer again.`,
    )) return;
    if (kind === "configure-webhook" && !window.confirm(
      "Enable the required events on the existing live Stripe webhook? This changes its event settings, not customer charges. Only the published app can perform this action.",
    )) return;
    setBusy(payment?.sessionId ?? "configuration"); setMessage(""); setError("");
    try {
      await apiRequest("POST", `/api/admin/billing/${kind}`, payment ? { sessionId: payment.sessionId, ...(linkEmail ? { email: linkEmail } : {}) } : {});
      setMessage(kind === "recover" ? "Purchased access restored. Email delivery is tracked separately." :
        kind === "retry-notifications" ? "Confirmation retry requested. Check its delivery status below." : "Required webhook events are enabled.");
      await load();
      if (kind === "recover") {
        await queryClient.invalidateQueries({ predicate: q =>
          q.queryKey.some(k => typeof k === "string" && (k.startsWith("/api/admin/users") || k === "/api/admin/stats")) });
        await onRecovered?.();
      }
    } catch (err) {
      // apiRequest errors read "<status>: <json body>"; surface the server's reason for account-link failures.
      let detail = "";
      if (linkEmail && err instanceof Error) {
        try { const body = JSON.parse(err.message.replace(/^\d{3}:\s*/, "")); if (typeof body?.error === "string") detail = body.error; } catch { /* fall through to the generic message */ }
      }
      if (detail) { setError(detail); return; }
      setError("The action could not be completed. Refresh the records and review the purchase or configuration status before trying again.");
    } finally { setBusy(null); }
  };

  return <Card className="mb-6">
    <CardHeader>
      <div className="flex flex-wrap justify-between items-center gap-3">
        <CardTitle>Paid purchases &amp; delivery</CardTitle>
        <Button variant="outline" disabled={!!busy || loading} onClick={() => { setLoading(true); void load(); }}>Refresh payments</Button>
      </div>
      <CardDescription>Latest 100 checkout sessions. One-time CoS purchases are not recurring Sponsor Monitor subscriptions. Restoring access never creates another charge.</CardDescription>
    </CardHeader>
    <CardContent>
      {error && <Alert variant="destructive" className="mb-3"><AlertDescription>{error}</AlertDescription></Alert>}
      {message && <p role="status" className="mb-3 text-sm">{message}</p>}
      {data && <div className="space-y-2 mb-4 text-sm">
        {!data.emailConfigured && <p>Email provider unavailable: confirmations are retained for retry.</p>}
        {!data.adminEmailConfigured && <p>Admin email address is not configured.</p>}
        {!data.stripePublicKeyConfigured && <p>Browser checkout needs a Stripe public key matching the backend's live/test mode.</p>}
        {!data.webhookConfigured && <div className="flex flex-wrap gap-3 items-center">
          <span>Required live webhook events are missing.</span>
          <Button variant="outline" disabled={!!busy} onClick={() => void action("configure-webhook")}>Configure webhook events</Button>
        </div>}
      </div>}
      {loading ? <p role="status">Loading payment records…</p> : data?.payments.length === 0 ? <p>No paid checkout sessions found.</p> :
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead><tr><th className="p-2">Buyer / purchase</th><th className="p-2">Amount</th><th className="p-2">Purchased access</th><th className="p-2">Email status</th><th className="p-2">Action</th></tr></thead>
            <tbody>{data?.payments.map(p => <tr key={p.sessionId} className="border-t">
              <td className="p-2"><div>{p.email ?? "Unmatched account"}</div><div>{readable(p.packageType ?? "Unknown package")}</div><div className="text-xs text-muted-foreground">{new Date(p.purchasedAt).toLocaleString()}</div></td>
              <td className="p-2 whitespace-nowrap">{amount(p)}</td>
              <td className="p-2"><Badge variant="outline">{p.fulfillmentStatus}</Badge>{p.credits !== null && <div>{p.credits} CoS credit{p.credits === 1 ? "" : "s"}</div>}{p.reason && <p className="text-xs max-w-xs mt-1">{p.reason}</p>}</td>
              <td className="p-2">{readable(p.notificationStatus)}</td>
              <td className="p-2">
                {p.fulfillmentStatus === "ready" && <Button size="sm" disabled={!!busy} onClick={() => void action("recover", p)}>Restore paid access</Button>}
                {p.fulfillmentStatus === "fulfilled" && p.notificationStatus !== "sent" && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void action("retry-notifications", p)}>Retry confirmations</Button>}
                {p.canLinkAccount && <form className="flex flex-wrap gap-2 items-center" onSubmit={e => {
                  e.preventDefault();
                  const email = (linkEmails[p.sessionId] ?? p.email ?? "").trim();
                  if (email) void action("recover", p, email);
                }}>
                  <input type="email" required aria-label={`Account email for ${p.sessionId}`} placeholder="Account email" disabled={!!busy}
                    className="h-8 w-48 rounded-md border bg-background px-2 text-xs"
                    value={linkEmails[p.sessionId] ?? p.email ?? ""}
                    onChange={e => setLinkEmails(prev => ({ ...prev, [p.sessionId]: e.target.value }))} />
                  <Button type="submit" size="sm" disabled={!!busy}>Link account &amp; restore</Button>
                </form>}
                {p.fulfillmentStatus === "fulfilled" && p.checks && <BuyerChecks checks={p.checks} onSaved={load} />}
                {!p.canLinkAccount && (p.fulfillmentStatus === "blocked" || p.fulfillmentStatus === "unmatched") && <span className="text-muted-foreground">Manual review needed</span>}
              </td>
            </tr>)}</tbody>
          </table>
        </div>}
    </CardContent>
  </Card>;
}
