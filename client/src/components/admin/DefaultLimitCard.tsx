import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';

const SETTING_KEY = 'defaultDailyLimit';

/**
 * The daily CoS check allowance for every account without an individual
 * limit, credits, or a plan. -1 means unlimited.
 */
export default function DefaultLimitCard() {
  const { toast } = useToast();
  const [current, setCurrent] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const res = await fetch('/api/admin/system-settings', { credentials: 'include' });
      if (!res.ok) throw new Error(`Failed to load settings (${res.status})`);
      const rows = await res.json();
      const value = (Array.isArray(rows) ? rows : []).find((r: { key: string }) => r.key === SETTING_KEY)?.value ?? '1';
      setCurrent(String(value));
      setInput(String(value));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load settings');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    const parsed = Number(input);
    if (input.trim() === '' || !Number.isInteger(parsed) || (parsed !== -1 && (parsed < 1 || parsed > 1000))) {
      toast({ title: 'Invalid value', description: 'Enter -1 for unlimited, or a whole number from 1 to 1000.', variant: 'destructive' });
      return;
    }
    if (parsed === -1 && !window.confirm('Give every free account unlimited daily checks?')) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/system-settings/${SETTING_KEY}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ value: parsed }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message ?? `Failed to save (${res.status})`);
      }
      setCurrent(String(parsed));
      toast({ title: 'Default limit saved', description: parsed === -1 ? 'Unlimited per day' : `${parsed} per day` });
    } catch (err) {
      toast({ title: 'Could not save', description: err instanceof Error ? err.message : 'Network error', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>Default daily limit</CardTitle>
        <CardDescription>
          Applies to every account that has no individual limit, credits or plan. A user's own limit set in the table below always wins.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loadError ? (
          <p role="alert" className="text-sm text-destructive">{loadError}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="default-daily-limit">Checks per day</Label>
                <Input id="default-daily-limit" type="number" min={-1} max={1000} step={1} className="w-36" value={input}
                  onChange={e => setInput(e.target.value)} disabled={current === null} />
              </div>
              <Button onClick={() => void save()} disabled={saving || current === null || input === current}>{saving ? 'Saving…' : 'Save'}</Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Current: <strong>{current === null ? 'loading…' : current === '-1' ? 'Unlimited' : `${current} per day`}</strong>. Use -1 for unlimited.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
