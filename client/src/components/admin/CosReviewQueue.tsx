import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, XCircle, Clock, RefreshCw, MailQuestion } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';

interface QueueCheck {
  name: string;
  passed: boolean;
  severity?: string;
  message?: string;
}

interface QueueItem {
  id: number;
  receiptId: string | null;
  filename: string;
  documentHash: string | null;
  userEmail: string | null;
  tier: 'single' | 'standard' | 'unlimited';
  pendingReason: string | null;
  needsMoreInfo: boolean;
  engineResult: string;
  confidence: number;
  verifiedAt: string;
  checks: QueueCheck[];
  systemError: string | null;
  /** Present when the upload was held because the same document kept coming back with small edits. */
  probe?: { reason: string; userExact: number; userSimilar: number; globalExact: number } | null;
}

const REASON_LABELS: Record<string, string> = {
  suspicious: 'Suspicious result',
  low_confidence: 'Low confidence',
  engine_error: 'Engine error',
  timeout: 'Engine timeout',
  probe_hold: 'Possible probing',
};

const TIER_LABELS: Record<QueueItem['tier'], string> = {
  single: 'Single check',
  standard: 'Starter / Pro',
  unlimited: 'Unlimited',
};

function probeExplanation(probe: NonNullable<QueueItem['probe']>): string {
  if (probe.reason === 'global_exact') {
    return `Held: ${probe.globalExact} edited copies of this same document were submitted across accounts in 7 days.`;
  }
  if (probe.reason === 'user_similar') {
    return `Held: this account submitted ${probe.userSimilar} near-identical copies of one document in 7 days.`;
  }
  return `Held: this account submitted ${probe.userExact} edited copies of the same document in 7 days.`;
}

function ageLabel(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`;
}

/**
 * Master control for CoS results a customer is waiting on. Admins see the full
 * engine output here (check names, confidence) that customers never receive,
 * decide Genuine or Fake, or ask the customer for more details. A decision
 * releases the customer's waiting state and emails them the verdict.
 */
export default function CosReviewQueue() {
  const { toast } = useToast();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [reasonFor, setReasonFor] = useState<{ id: number; verdict: 'approved' | 'fake' } | null>(null);
  const [reason, setReason] = useState('');
  const [customerNote, setCustomerNote] = useState('');
  const focusId = Number(new URLSearchParams(window.location.search).get('id')) || null;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/cos-review/pending?limit=50', { credentials: 'include' });
      if (!res.ok) throw new Error(`Failed to load queue (${res.status})`);
      const body = await res.json();
      setItems(body.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load queue');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // load() handles its own errors and never rejects.
    const tick = () => {
      void load();
    };
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const decide = async (item: QueueItem, verdict: 'approved' | 'fake') => {
    const note = reason.trim();
    if (verdict === 'fake' && !note) {
      toast({ title: 'Reason required', description: 'Explain why this document is fake.', variant: 'destructive' });
      return;
    }
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/logs/${item.id}/feedback`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          adminStatus: verdict,
          ...(note ? { adminFeedback: note } : {}),
          ...(customerNote.trim() ? { customerNote: customerNote.trim() } : {}),
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'Failed to save decision');
      toast({
        title: verdict === 'fake' ? 'Marked Fake' : 'Marked Genuine',
        description: item.userEmail ? `${item.userEmail} has been emailed the result.` : 'The customer has been notified.',
      });
      setReasonFor(null);
      setReason('');
      setCustomerNote('');
      await load();
    } catch (err) {
      toast({ title: 'Could not save decision', description: err instanceof Error ? err.message : 'Network error', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const requestInfo = async (item: QueueItem) => {
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/admin/cos-review/${item.id}/request-info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ note: reason.trim() || undefined }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'Failed to send request');
      toast({ title: 'Customer asked for more details' });
      setReason('');
      await load();
    } catch (err) {
      toast({ title: 'Could not send request', description: err instanceof Error ? err.message : 'Network error', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Review queue</h2>
          <p className="text-sm text-muted-foreground">Customers waiting on a result, oldest first. A decision emails them the verdict.</p>
        </div>
        <Button variant="outline" onClick={() => { void load(); }} disabled={loading} className="min-h-[44px]">
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!loading && !error && items.length === 0 && (
        <Card><CardContent className="py-10 text-center text-muted-foreground">Nothing is waiting for review.</CardContent></Card>
      )}

      {items.map((item) => (
        <Card key={item.id} className={focusId === item.id ? 'ring-2 ring-primary' : undefined}>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base">#{item.id} · {item.filename}</CardTitle>
              <Badge variant="outline">{TIER_LABELS[item.tier]}</Badge>
              <Badge variant="secondary">{REASON_LABELS[item.pendingReason ?? 'suspicious'] ?? 'Needs review'}</Badge>
              {item.needsMoreInfo && <Badge variant="outline">Details requested</Badge>}
              <span className="ml-auto flex items-center gap-1 text-sm text-muted-foreground"><Clock className="h-4 w-4" />waiting {ageLabel(item.verifiedAt)}</span>
            </div>
            <CardDescription>
              {item.userEmail ?? 'unknown user'} · engine said <strong>{item.engineResult}</strong> ({item.confidence}%) · hash {item.documentHash?.slice(0, 16) ?? 'n/a'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {item.systemError && <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">Engine error: {item.systemError}</p>}
            {item.probe && (
              <p className="rounded-md bg-muted p-3 text-sm">
                {probeExplanation(item.probe)} Check the filename and timing before releasing: honest customers sometimes re-save a PDF.
              </p>
            )}

            {item.checks.length > 0 && (
              <ul className="space-y-1 text-sm">
                {item.checks.map((c, i) => (
                  <li key={i} className="flex items-start gap-2">
                    {c.passed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />}
                    <span><span className="font-medium">{c.name}</span>{c.message ? <span className="text-muted-foreground"> · {c.message}</span> : null}</span>
                  </li>
                ))}
              </ul>
            )}

            {reasonFor?.id === item.id ? (
              <div className="space-y-2">
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={reasonFor.verdict === 'fake' ? 'Why is this document fake? (required, teaches the AI)' : 'Optional note'}
                  rows={3}
                />
                <Textarea
                  value={customerNote}
                  onChange={(e) => setCustomerNote(e.target.value)}
                  placeholder="Note to the customer (optional). They see it in their account history and in the result email."
                  maxLength={1000}
                  rows={2}
                />
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    className="min-h-[44px] sm:flex-1"
                    variant={reasonFor.verdict === 'fake' ? 'destructive' : 'default'}
                    disabled={busyId === item.id}
                    onClick={() => { void decide(item, reasonFor.verdict); }}
                  >
                    Confirm {reasonFor.verdict === 'fake' ? 'Fake' : 'Genuine'}
                  </Button>
                  <Button className="min-h-[44px] sm:flex-1" variant="outline" onClick={() => { setReasonFor(null); setReason(''); }}>Cancel</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button className="min-h-[44px] sm:flex-1" disabled={busyId === item.id} onClick={() => { setReasonFor({ id: item.id, verdict: 'approved' }); setReason(''); setCustomerNote(''); }}>
                  <CheckCircle2 className="mr-2 h-4 w-4" />Mark Genuine
                </Button>
                <Button className="min-h-[44px] sm:flex-1" variant="destructive" disabled={busyId === item.id} onClick={() => { setReasonFor({ id: item.id, verdict: 'fake' }); setReason(''); setCustomerNote(''); }}>
                  <XCircle className="mr-2 h-4 w-4" />Mark Fake
                </Button>
                <Button className="min-h-[44px] sm:flex-1" variant="outline" disabled={busyId === item.id || item.needsMoreInfo} onClick={() => { void requestInfo(item); }}>
                  <MailQuestion className="mr-2 h-4 w-4" />{item.needsMoreInfo ? 'Details requested' : 'Request details'}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
