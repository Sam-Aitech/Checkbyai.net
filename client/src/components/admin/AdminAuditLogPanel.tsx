import { Fragment, useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface AuditEntry {
  id: number;
  occurredAt: string;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  method: string;
  path: string;
  targetType: string | null;
  targetId: string | null;
  outcome: 'intent' | 'success' | 'denied' | 'failed';
  statusCode: number | null;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  requestBody: Record<string, unknown> | null;
}

type OutcomeFilter = 'all' | AuditEntry['outcome'];

const PAGE_SIZE = 50;

const OUTCOME_STYLE: Record<AuditEntry['outcome'], string> = {
  success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
  denied: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  failed: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  intent: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300',
};

const FILTERS: OutcomeFilter[] = ['all', 'success', 'denied', 'failed', 'intent'];

function Json({ label, value }: { label: string; value: Record<string, unknown> | null }) {
  if (!value) return null;
  return (
    <div>
      <p className="text-xs font-semibold text-gray-500 dark:text-slate-400 mb-1">{label}</p>
      <pre className="text-xs bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded p-2 overflow-x-auto max-h-48">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

/**
 * Read-only trail of admin actions (admin_audit_log). Rows are append-only; this panel
 * has no edit or delete controls by design.
 */
export default function AdminAuditLogPanel() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [outcome, setOutcome] = useState<OutcomeFilter>('all');
  const [openId, setOpenId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (outcome !== 'all') params.set('outcome', outcome);
      const res = await fetch(`/api/admin/audit-log?${params}`, { credentials: 'include' });
      if (res.status === 403) throw new Error('Only the account owner can view the audit log.');
      if (!res.ok) throw new Error(`Failed to load audit log (${res.status})`);
      const body = await res.json();
      setEntries(Array.isArray(body.data) ? body.data : []);
      setTotal(typeof body.total === 'number' ? body.total : 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit log');
    } finally {
      setLoading(false);
    }
  }, [offset, outcome]);

  useEffect(() => { void load(); }, [load]);

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + PAGE_SIZE, total);

  return (
    <Card className="bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 shadow-sm">
      <CardHeader>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <CardTitle className="text-gray-900 dark:text-white">Admin audit log</CardTitle>
            <CardDescription className="text-gray-500 dark:text-slate-400">
              Every admin change, newest first. Read-only; entries are never edited or deleted.
            </CardDescription>
          </div>
          <Button variant="outline" size="icon" onClick={() => void load()} aria-label="Refresh audit log">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
        <div className="flex gap-2 flex-wrap pt-2">
          {FILTERS.map((f) => (
            <Button
              key={f}
              size="sm"
              variant={outcome === f ? 'default' : 'outline'}
              onClick={() => { setOffset(0); setOutcome(f); }}
            >
              {f === 'all' ? 'All' : f}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400 mb-3">{error}</p>}
        {!error && !loading && entries.length === 0 && (
          <p className="text-sm text-gray-500 dark:text-slate-400">No audit entries yet.</p>
        )}
        {entries.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((e) => (
                  <Fragment key={e.id}>
                    <TableRow>
                      <TableCell className="whitespace-nowrap text-xs">{new Date(e.occurredAt).toLocaleString()}</TableCell>
                      <TableCell className="text-xs">{e.actorEmail ?? e.actorId ?? 'unknown'}</TableCell>
                      <TableCell className="font-mono text-xs">{e.action}</TableCell>
                      <TableCell className="text-xs">
                        {e.targetType ?? ''}{e.targetId ? ` ${e.targetId}` : ''}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={OUTCOME_STYLE[e.outcome]}>
                          {e.outcome}{e.statusCode ? ` ${e.statusCode}` : ''}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button size="sm" variant="ghost" onClick={() => setOpenId(openId === e.id ? null : e.id)}>
                          {openId === e.id ? 'Hide' : 'Details'}
                        </Button>
                      </TableCell>
                    </TableRow>
                    {openId === e.id && (
                      <TableRow>
                        <TableCell colSpan={6}>
                          <div className="grid gap-3 md:grid-cols-3">
                            <Json label="Before" value={e.beforeState} />
                            <Json label="After" value={e.afterState} />
                            <Json label="Request body (redacted)" value={e.requestBody} />
                          </div>
                          <p className="text-xs text-gray-500 dark:text-slate-400 mt-2">
                            {e.method} {e.path}{e.actorRole ? ` · role ${e.actorRole}` : ''}
                          </p>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between pt-4">
            <span className="text-xs text-gray-500 dark:text-slate-400">{pageStart}-{pageEnd} of {total}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                <ChevronLeft className="w-4 h-4" /> Newer
              </Button>
              <Button size="sm" variant="outline" disabled={pageEnd >= total || loading} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Older <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
