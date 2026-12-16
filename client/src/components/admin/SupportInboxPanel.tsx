import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';

interface Ticket {
  id: number;
  userId: string;
  userEmail: string | null;
  subject: string;
  message: string;
  status: 'open' | 'resolved';
  adminReply: string | null;
  repliedAt: string | null;
  createdAt: string;
}

type Filter = 'open' | 'resolved' | 'all';

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.message ?? body?.error ?? `${fallback} (${res.status})`;
}

/** Customer support requests with reply. A reply resolves the ticket and emails the customer. */
export default function SupportInboxPanel() {
  const { toast } = useToast();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [openId, setOpenId] = useState<number | null>(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/support/tickets', { credentials: 'include' });
      if (!res.ok) throw new Error(await readError(res, 'Failed to load tickets'));
      const body = await res.json();
      setTickets(Array.isArray(body) ? body : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tickets');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openCount = tickets.filter(t => t.status === 'open').length;
  const shown = tickets.filter(t => filter === 'all' || t.status === filter);

  const send = async (ticket: Ticket) => {
    const text = reply.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const res = await fetch(`/api/admin/support/tickets/${ticket.id}/reply`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ reply: text }),
      });
      if (!res.ok) throw new Error(await readError(res, 'Failed to send reply'));
      const body = await res.json();
      toast({
        title: 'Reply saved',
        description: body.emailed ? 'The customer has been emailed.' : 'The customer was not emailed; they can read it in their dashboard.',
      });
      setReply('');
      setOpenId(null);
      await load();
    } catch (err) {
      toast({ title: 'Could not send reply', description: err instanceof Error ? err.message : 'Network error', variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              Support inbox
              {openCount > 0 && <Badge variant="destructive">{openCount} open</Badge>}
            </CardTitle>
            <CardDescription>Newest first, latest 200. Replying resolves the ticket and emails the customer.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {(['open', 'resolved', 'all'] as const).map(f => (
              <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)}>
                {f[0].toUpperCase() + f.slice(1)}
              </Button>
            ))}
            <Button variant="outline" size="icon" aria-label="Refresh tickets" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {loading && tickets.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">Loading tickets…</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">{filter === 'open' ? 'No open tickets.' : 'No tickets to show.'}</p>
        ) : (
          <ul className="space-y-2">
            {shown.map(t => (
              <li key={t.id} className="rounded-lg border p-3 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium break-words">{t.subject}</span>
                      <Badge variant={t.status === 'open' ? 'destructive' : 'secondary'}>{t.status}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{t.userEmail ?? 'Account removed'} · {new Date(t.createdAt).toLocaleString('en-GB')}</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => { setOpenId(openId === t.id ? null : t.id); setReply(''); }}>
                    {openId === t.id ? 'Close' : t.status === 'open' ? 'Reply' : 'View'}
                  </Button>
                </div>
                <p className="text-sm whitespace-pre-wrap break-words">{t.message}</p>
                {t.adminReply && (
                  <div className="rounded-md bg-muted p-2 text-sm">
                    <p className="text-xs text-muted-foreground mb-1">Replied {t.repliedAt ? new Date(t.repliedAt).toLocaleString('en-GB') : ''}</p>
                    <p className="whitespace-pre-wrap break-words">{t.adminReply}</p>
                  </div>
                )}
                {openId === t.id && (
                  <div className="space-y-2">
                    <Label htmlFor={`reply-${t.id}`}>{t.adminReply ? 'Send another reply' : 'Your reply'}</Label>
                    <Textarea id={`reply-${t.id}`} maxLength={5000} className="min-h-[100px]" value={reply} onChange={e => setReply(e.target.value)} />
                    <Button size="sm" disabled={sending || !reply.trim()} onClick={() => void send(t)}>
                      <Send className="w-4 h-4 mr-2" />{sending ? 'Sending…' : 'Send reply'}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
