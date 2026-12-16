import { useCallback, useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';

export interface ManagedUser {
  id: string;
  email?: string | null;
  role: string;
  subscriptionStatus?: string | null;
  credits?: number | null;
  cosCheckSubscription?: boolean | null;
  ipExempt?: boolean | null;
}

interface AuditEntry {
  id: number;
  changedBy: string | null;
  source: string;
  previousStatus: string;
  newStatus: string;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

type CreditOperation = 'add' | 'deduct' | 'set';

const SOURCE_LABEL: Record<string, string> = {
  stripe_webhook: 'Stripe',
  admin_override: 'Admin',
  system: 'System',
};

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.message ?? body?.error ?? `${fallback} (${res.status})`;
}

interface Props {
  user: ManagedUser | null;
  onClose: () => void;
  /** Called after any change so the users table can refresh. */
  onChanged: () => void | Promise<void>;
}

/**
 * Per-user account tools that do not fit a table row: CoS credit adjustments
 * (with a mandatory reason), the COS subscription and IP exemption flags, and
 * the subscription and credit audit history.
 */
export default function UserAccountDialog({ user, onClose, onChanged }: Props) {
  const { toast } = useToast();
  const [balance, setBalance] = useState<number>(0);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [cosSubscription, setCosSubscription] = useState(false);
  const [ipExempt, setIpExempt] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [auditError, setAuditError] = useState('');

  const userId = user?.id ?? null;

  const loadAudit = useCallback(async (id: string) => {
    setAuditError('');
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}/subscription-audit?limit=50`, { credentials: 'include' });
      if (!res.ok) throw new Error(await readError(res, 'Failed to load history'));
      const body = await res.json();
      setAudit(Array.isArray(body) ? body : []);
    } catch (err) {
      setAudit([]);
      setAuditError(err instanceof Error ? err.message : 'Failed to load history');
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    setBalance(user?.credits ?? 0);
    setCosSubscription(!!user?.cosCheckSubscription);
    setIpExempt(!!user?.ipExempt);
    setAmount('');
    setReason('');
    setAudit(null);
    void loadAudit(userId);
    // Reset only when a different user is opened.
  }, [userId, loadAudit]);

  const adjust = async (operation: CreditOperation) => {
    if (!user || busy) return;
    const parsed = Number(amount);
    if (!Number.isInteger(parsed) || parsed < 0 || amount.trim() === '') {
      toast({ title: 'Enter a whole number, 0 or higher', variant: 'destructive' });
      return;
    }
    if (!reason.trim()) {
      toast({ title: 'A reason is required', description: 'It is saved in the audit history.', variant: 'destructive' });
      return;
    }
    if (operation === 'set' && !window.confirm(`Replace ${user.email ?? 'this user'}'s balance of ${balance} with ${parsed}?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}/credits`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ operation, amount: parsed, reason: reason.trim() }),
      });
      if (!res.ok) throw new Error(await readError(res, 'Failed to update credits'));
      const body = await res.json();
      setBalance(body.creditsAfter ?? balance);
      toast({ title: 'Credits updated', description: `${body.creditsBefore} to ${body.creditsAfter}` });
      setAmount('');
      setReason('');
      await onChanged();
      // The audit write is fire-and-forget on the server, so give it a moment.
      window.setTimeout(() => void loadAudit(user.id), 400);
    } catch (err) {
      toast({ title: 'Could not update credits', description: err instanceof Error ? err.message : 'Network error', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const toggleFlag = async (flag: 'cos-subscription' | 'ip-exempt', next: boolean) => {
    if (!user || busy) return;
    const prompt = flag === 'cos-subscription'
      ? (next
        ? `Give ${user.email ?? 'this user'} an unlimited COS Check subscription? They will be emailed.`
        : `Remove the COS Check subscription from ${user.email ?? 'this user'}? They will be emailed.`)
      : (next
        ? `Exempt ${user.email ?? 'this user'} from IP rate limits?`
        : `Apply IP rate limits to ${user.email ?? 'this user'} again?`);
    if (!window.confirm(prompt)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}/${flag}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(flag === 'cos-subscription' ? { active: next } : { exempt: next }),
      });
      if (!res.ok) throw new Error(await readError(res, 'Failed to update'));
      if (flag === 'cos-subscription') setCosSubscription(next); else setIpExempt(next);
      toast({ title: flag === 'cos-subscription' ? (next ? 'COS subscription activated' : 'COS subscription removed') : (next ? 'IP exemption granted' : 'IP exemption removed') });
      await onChanged();
    } catch (err) {
      toast({ title: 'Could not update', description: err instanceof Error ? err.message : 'Network error', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const detail = (entry: AuditEntry): string => {
    const m = entry.metadata ?? {};
    if (typeof m.action === 'string' && typeof m.creditsBefore !== 'number') {
      return m.action.charAt(0).toUpperCase() + m.action.slice(1);
    }
    if (typeof m.creditsBefore === 'number' && typeof m.creditsAfter === 'number') {
      return `Credits ${m.creditsBefore} to ${m.creditsAfter}`;
    }
    return entry.previousStatus === entry.newStatus ? entry.newStatus : `${entry.previousStatus} to ${entry.newStatus}`;
  };

  return (
    <Dialog open={!!user} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="truncate">{user?.email ?? user?.id}</DialogTitle>
          <DialogDescription>Plan: {user?.subscriptionStatus || 'free'}. Changes here are recorded in the history below.</DialogDescription>
        </DialogHeader>

        <section className="space-y-3" aria-labelledby="credits-heading">
          <h3 id="credits-heading" className="text-sm font-semibold">CoS credits</h3>
          <p className="text-sm text-muted-foreground">Current balance: <strong className="text-foreground">{balance}</strong></p>
          <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="credit-amount">Amount</Label>
              <Input id="credit-amount" type="number" min={0} step={1} value={amount} onChange={e => setAmount(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="credit-reason">Reason (required)</Label>
              <Input id="credit-reason" maxLength={160} placeholder="e.g. Paid £4.99, checkout not matched" value={reason} onChange={e => setReason(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void adjust('add')}>Add</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void adjust('deduct')}>Deduct</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void adjust('set')}>Set exact balance</Button>
          </div>
        </section>

        <section className="space-y-3 border-t pt-4" aria-labelledby="flags-heading">
          <h3 id="flags-heading" className="text-sm font-semibold">Access flags</h3>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="flag-cos-sub">COS Check subscription</Label>
              <p className="text-xs text-muted-foreground">Unlimited document checks, no credits used. Use for paying subscribers or comps.</p>
            </div>
            <Switch id="flag-cos-sub" checked={cosSubscription} disabled={busy} onCheckedChange={v => void toggleFlag('cos-subscription', v)} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="flag-ip-exempt">IP rate-limit exemption</Label>
              <p className="text-xs text-muted-foreground">For users behind a shared network (office, university) who hit the IP limit.</p>
            </div>
            <Switch id="flag-ip-exempt" checked={ipExempt} disabled={busy} onCheckedChange={v => void toggleFlag('ip-exempt', v)} />
          </div>
        </section>

        <section className="space-y-2 border-t pt-4" aria-labelledby="history-heading">
          <h3 id="history-heading" className="text-sm font-semibold flex items-center gap-2"><History className="w-4 h-4" />History</h3>
          {audit === null ? (
            <p role="status" className="text-sm text-muted-foreground">Loading history…</p>
          ) : auditError ? (
            <p role="alert" className="text-sm text-destructive">{auditError}</p>
          ) : audit.length === 0 ? (
            <p className="text-sm text-muted-foreground">No recorded changes for this account.</p>
          ) : (
            <ul className="space-y-2">
              {audit.map(entry => (
                <li key={entry.id} className="rounded-md border p-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">{detail(entry)}</span>
                    <span className="text-xs text-muted-foreground">{new Date(entry.createdAt).toLocaleString('en-GB')}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {SOURCE_LABEL[entry.source] ?? entry.source}
                    {entry.changedBy && entry.source === 'admin_override' ? ` (${entry.changedBy.slice(0, 8)})` : ''}
                    {entry.reason ? `: ${entry.reason}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
