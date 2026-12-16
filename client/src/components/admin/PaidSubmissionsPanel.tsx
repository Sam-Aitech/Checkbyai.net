import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Phone, RefreshCw, Save, Send, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';

export interface PaidSubmission {
  id: number;
  email: string;
  packageType: string;
  paymentStatus: string | null;
  reviewStatus: string | null;
  priority: boolean | null;
  phoneConsultationRequested: boolean | null;
  employerName: string | null;
  jobTitle: string | null;
  cosReferenceNumber: string | null;
  howApplied: string | null;
  emailsReceived: string | null;
  confirmationDetails: string | null;
  additionalNotes: string | null;
  expertVerdict: string | null;
  expertConfidence: number | null;
  documentAnalysisReport: string | null;
  recommendations: string | null;
  employerVerificationResult: { recommendedChecks?: string[]; governmentResources?: Record<string, string> } | null;
  reportDelivered: boolean | null;
  createdAt: string;
}

const VERDICTS = ['genuine', 'suspicious', 'fake', 'inconclusive'] as const;

const STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting for review',
  in_progress: 'In progress',
  completed: 'Review complete',
};

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.message ?? body?.error ?? `${fallback} (${res.status})`;
}

/**
 * Queue for paid expert-review purchases (the `master` package creates a row
 * here with priority and a phone consultation request). Nothing else in the
 * product surfaces these rows, so a paying customer is invisible without it.
 */
export default function PaidSubmissionsPanel() {
  const { toast } = useToast();
  const [items, setItems] = useState<PaidSubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ expertVerdict: '', expertConfidence: '', documentAnalysisReport: '', recommendations: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/paid-submissions', { credentials: 'include' });
      if (!res.ok) throw new Error(await readError(res, 'Failed to load submissions'));
      const body = await res.json();
      setItems(Array.isArray(body) ? body : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load submissions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const selected = useMemo(() => items.find(i => i.id === selectedId) ?? null, [items, selectedId]);
  const waiting = items.filter(i => i.reviewStatus !== 'completed').length;

  const open = (item: PaidSubmission) => {
    setSelectedId(item.id);
    setForm({
      expertVerdict: item.expertVerdict ?? '',
      expertConfidence: item.expertConfidence === null ? '' : String(item.expertConfidence),
      documentAnalysisReport: item.documentAnalysisReport ?? '',
      recommendations: item.recommendations ?? '',
    });
  };

  const run = async (label: string, request: () => Promise<Response>, success: string) => {
    if (busy) return false;
    setBusy(true);
    try {
      const res = await request();
      if (!res.ok) throw new Error(await readError(res, label));
      toast({ title: success });
      await load();
      return true;
    } catch (err) {
      toast({ title: label, description: err instanceof Error ? err.message : 'Network error', variant: 'destructive' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = (complete: boolean) => {
    if (!selected) return;
    const confidence = form.expertConfidence === '' ? null : Number(form.expertConfidence);
    if (complete && (!form.expertVerdict || confidence === null)) {
      toast({ title: 'Verdict and confidence are required to complete a review', variant: 'destructive' });
      return;
    }
    if (confidence !== null && (!Number.isInteger(confidence) || confidence < 0 || confidence > 100)) {
      toast({ title: 'Confidence must be a whole number from 0 to 100', variant: 'destructive' });
      return;
    }
    void run('Could not save review', () => fetch(`/api/admin/paid-submissions/${selected.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        reviewStatus: complete ? 'completed' : 'in_progress',
        ...(form.expertVerdict ? { expertVerdict: form.expertVerdict } : {}),
        ...(confidence !== null ? { expertConfidence: confidence } : {}),
        documentAnalysisReport: form.documentAnalysisReport,
        recommendations: form.recommendations,
      }),
    }), complete ? 'Review completed' : 'Draft saved');
  };

  const sendReport = (item: PaidSubmission) => {
    if (!window.confirm(`Email the verification report to ${item.email}? This cannot be undone.`)) return;
    void run('Could not send report', () => fetch(`/api/admin/paid-submissions/${item.id}/send-report`, {
      method: 'POST', credentials: 'include',
    }), 'Report emailed to the customer');
  };

  const verifyEmployer = (item: PaidSubmission) => void run('Employer check failed', () => fetch(
    `/api/admin/paid-submissions/${item.id}/verify-employer`, { method: 'POST', credentials: 'include' },
  ), 'Employer checklist recorded');

  const field = (label: string, value: string | null, mono = false) => (
    <div>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <p className={`text-sm whitespace-pre-wrap break-words ${mono ? 'font-mono' : ''}`}>{value || 'Not provided'}</p>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5" />
              Paid expert reviews
              {waiting > 0 && <Badge variant="destructive">{waiting} waiting</Badge>}
            </CardTitle>
            <CardDescription>
              Customers who bought the expert review package. Priority items first. Complete the review, then send the report.
            </CardDescription>
          </div>
          <Button variant="outline" size="icon" aria-label="Refresh submissions" onClick={() => void load()} disabled={loading || busy}>
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        {selected ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">Submission #{selected.id}</h3>
                <p className="text-sm text-muted-foreground">{selected.email}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge variant={selected.packageType === 'full' ? 'default' : 'secondary'}>{selected.packageType === 'full' ? 'Full package' : 'Normal'}</Badge>
                {selected.priority && <Badge className="bg-orange-500 text-white">Priority</Badge>}
                {selected.phoneConsultationRequested && <Badge variant="outline"><Phone className="w-3 h-3 mr-1" />Phone consultation</Badge>}
                {selected.paymentStatus && selected.paymentStatus !== 'paid' && <Badge variant="destructive">Payment: {selected.paymentStatus}</Badge>}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {field('Employer', selected.employerName)}
              {field('Job title', selected.jobTitle)}
              {field('CoS reference', selected.cosReferenceNumber, true)}
              {field('How they applied', selected.howApplied)}
              {field('Emails received', selected.emailsReceived)}
              {field('Confirmation details', selected.confirmationDetails)}
              {field('Additional notes', selected.additionalNotes)}
            </div>

            {selected.packageType === 'full' && (
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">Employer sponsor check</span>
                  <Button variant="outline" size="sm" disabled={busy || !selected.employerName} onClick={() => verifyEmployer(selected)}>
                    Record checklist
                  </Button>
                </div>
                {!selected.employerName && <p className="text-xs text-muted-foreground">The customer has not given an employer name yet.</p>}
                {selected.employerVerificationResult?.recommendedChecks && (
                  <ul className="list-disc pl-5 text-xs space-y-0.5">
                    {selected.employerVerificationResult.recommendedChecks.map(c => <li key={c}>{c}</li>)}
                  </ul>
                )}
                {selected.employerVerificationResult?.governmentResources && (
                  <p className="text-xs flex flex-wrap gap-3">
                    {Object.entries(selected.employerVerificationResult.governmentResources).map(([name, url]) => (
                      <a key={name} href={url} target="_blank" rel="noopener noreferrer" className="underline">{name}</a>
                    ))}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">This records a checklist only. The sponsor register must still be checked by hand.</p>
              </div>
            )}

            <div className="space-y-4 border-t pt-4">
              <h4 className="font-semibold">Expert review</h4>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ps-verdict">Verdict</Label>
                  <select id="ps-verdict" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={form.expertVerdict}
                    onChange={e => setForm(f => ({ ...f, expertVerdict: e.target.value }))}>
                    <option value="">Select verdict</option>
                    {VERDICTS.map(v => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ps-confidence">Confidence (%)</Label>
                  <Input id="ps-confidence" type="number" min={0} max={100} value={form.expertConfidence}
                    onChange={e => setForm(f => ({ ...f, expertConfidence: e.target.value }))} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ps-report">Analysis report</Label>
                <Textarea id="ps-report" className="min-h-[140px]" placeholder="What you found in the document and why."
                  value={form.documentAnalysisReport} onChange={e => setForm(f => ({ ...f, documentAnalysisReport: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ps-reco">Recommendations</Label>
                <Textarea id="ps-reco" className="min-h-[80px]" placeholder="What the customer should do next."
                  value={form.recommendations} onChange={e => setForm(f => ({ ...f, recommendations: e.target.value }))} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => save(false)}><Save className="w-4 h-4 mr-2" />Save draft</Button>
                <Button disabled={busy} onClick={() => save(true)}><CheckCircle2 className="w-4 h-4 mr-2" />Complete review</Button>
                <Button variant="outline" disabled={busy || selected.reviewStatus !== 'completed' || !!selected.reportDelivered} onClick={() => sendReport(selected)}>
                  <Send className="w-4 h-4 mr-2" />{selected.reportDelivered ? 'Report sent' : 'Send report to customer'}
                </Button>
                <Button variant="ghost" onClick={() => setSelectedId(null)}>Back to list</Button>
              </div>
              {selected.reviewStatus !== 'completed' && <p className="text-xs text-muted-foreground">Sending the report unlocks once the review is completed.</p>}
            </div>
          </div>
        ) : loading ? (
          <p role="status" className="text-sm text-muted-foreground">Loading submissions…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">No paid expert-review submissions yet.</p>
        ) : (
          <ul className="space-y-2">
            {items.map(item => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">#{item.id}</span>
                    <Badge variant={item.reviewStatus === 'completed' ? 'secondary' : 'outline'}>{STATUS_LABEL[item.reviewStatus ?? 'pending'] ?? item.reviewStatus}</Badge>
                    {item.priority && <Badge className="bg-orange-500 text-white">Priority</Badge>}
                    {item.phoneConsultationRequested && <Phone className="w-3.5 h-3.5 text-muted-foreground" aria-label="Phone consultation requested" />}
                    {item.reportDelivered && <Badge variant="secondary">Report sent</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground truncate">{item.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {[item.employerName, item.jobTitle].filter(Boolean).join(' · ') || 'Details not submitted yet'} · {new Date(item.createdAt).toLocaleDateString('en-GB')}
                  </p>
                </div>
                <Button size="sm" onClick={() => open(item)}>Review</Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
