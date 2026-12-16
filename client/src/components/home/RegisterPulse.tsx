import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { STALE_TIMES } from "@/lib/queryDefaults";
import { formatRunDate } from "@/lib/registerDates";
import { toSponsorSlug } from "@/lib/sponsorSearch";

interface NightlyStats {
  totalActive: number;
  lastRunDate: string | null;
  digestDate: string | null;
  isDigestCurrent: boolean;
  addedCount: number;
  removedCount: number;
  changesCount: number;
  revokedLast12Months: number;
  staleDays: number;
}

interface LatestChange {
  changeType: string;
  previousValue: string | null;
  newValue: string | null;
  detectedAt: string;
  companyName: string;
  companyId: number;
}

const unwrap = <T,>(res: unknown, fallback?: T) => ((res as { data?: T })?.data ?? (res as T) ?? fallback) as T;

function describeChange(c: LatestChange): string {
  const date = new Date(c.detectedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const ratings = c.previousValue && c.newValue ? ` from ${c.previousValue} to ${c.newValue}` : "";
  switch (c.changeType) {
    case "REMOVED_REVOKED":
      return `had its licence revoked, detected ${date}`;
    case "DOWNGRADED":
      return `was downgraded${ratings}, detected ${date}`;
    case "UPGRADED":
      return `was upgraded${ratings}, detected ${date}`;
    default:
      return `changed, detected ${date}`;
  }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-surface-inverse-muted">{label}</dt>
      <dd className="type-h2 mt-1 tabular-nums text-surface-inverse-foreground">{value}</dd>
    </div>
  );
}

/**
 * Live register status for the hero: when the register was last checked and what the last run
 * found. It replaces the status banner, stats bar, digest block and latest-change box, which
 * all read the same two endpoints.
 */
export default function RegisterPulse() {
  const stats = useQuery<NightlyStats>({
    queryKey: ["/api/sponsors/nightly-stats"],
    staleTime: 60 * 1000,
    refetchInterval: 3 * 60 * 1000,
    refetchOnWindowFocus: true,
    select: (res) => unwrap<NightlyStats>(res),
  });
  const latest = useQuery<LatestChange | null>({
    queryKey: ["/api/sponsors/latest-change"],
    staleTime: STALE_TIMES.INFREQUENT,
    select: (res) => ((res as { data?: LatestChange | null })?.data ?? null),
  });

  const s = stats.data;
  const ready = !stats.isLoading && !!s && !!s.lastRunDate;
  const dash = "—";
  const num = (n: number | undefined) => (ready && n !== undefined ? n.toLocaleString("en-GB") : dash);
  const isStale = ready && s.staleDays >= 3;
  const change = latest.data && latest.data.companyName ? latest.data : null;

  return (
    <aside aria-labelledby="register-pulse-title" aria-busy={stats.isLoading} className="rounded-lg border border-surface-inverse-border p-6 sm:p-8">
      <h2 id="register-pulse-title" className="type-caption uppercase text-surface-inverse-muted">
        Register status
      </h2>
      <p className="type-h3 mt-3 text-surface-inverse-foreground">
        {ready ? `Checked ${formatRunDate(s.lastRunDate).toLowerCase()}` : "Checking the register"}
      </p>
      {isStale && (
        <p className="mt-2 flex items-start gap-2 text-sm text-surface-inverse-foreground" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Register data may be out of date. The nightly update may have been delayed.
        </p>
      )}

      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-6">
        <Stat label="Active licensed sponsors" value={num(s?.totalActive)} />
        <Stat label="Revoked, last 12 months" value={num(s?.revokedLast12Months)} />
        <Stat label={ready && s && !s.isDigestCurrent ? `New, as of ${formatRunDate(s.digestDate).toLowerCase()}` : "New in last run"} value={num(s?.addedCount)} />
        <Stat label="Revoked in last run" value={num(s?.removedCount)} />
      </dl>

      {change && (
        <div className="mt-6 border-t border-surface-inverse-border pt-5 text-sm">
          <p className="type-caption uppercase text-surface-inverse-muted">Latest detection</p>
          <p className="mt-2 leading-relaxed text-surface-inverse-foreground">
            <Link
              href={`/sponsor/${change.companyId}/${toSponsorSlug(change.companyName)}`}
              className="font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
            >
              {change.companyName}
            </Link>{" "}
            {describeChange(change)}.
          </p>
        </div>
      )}

      <Link
        href="/sponsor-changes"
        className="mt-6 inline-flex min-h-11 items-center gap-1 rounded text-sm font-medium text-surface-inverse-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
      >
        See all licence changes <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </aside>
  );
}
