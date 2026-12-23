import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowRight, XCircle } from "lucide-react";
import { Section } from "@/components/layout/Section";
import { Button } from "@/components/ui/button";
import { formatRunDate } from "@/lib/registerDates";
import { formatGroupedRevocationMeta, groupRecentRevocations, type RawRevokedEntry } from "@/lib/recentRevocations";
import { toSponsorSlug } from "@/lib/sponsorSearch";

export default function RecentChanges() {
  const { data, isLoading } = useQuery<RawRevokedEntry[]>({
    queryKey: ["/api/sponsors/recently-revoked"],
    staleTime: 60 * 1000,
    refetchInterval: 3 * 60 * 1000,
    refetchOnWindowFocus: true,
    select: (res) => {
      const rows = (res as { data?: unknown })?.data ?? res;
      return Array.isArray(rows) ? (rows as RawRevokedEntry[]) : [];
    },
  });

  const grouped = data ? groupRecentRevocations(data) : [];

  return (
    <Section aria-labelledby="recent-changes-title" width="narrow">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="recent-changes-title" className="type-h2">
            Recently revoked licences
          </h2>
          <p className="type-body mt-2 text-muted-foreground">Latest removals from the Home Office register, updated each weeknight.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/sponsor-changes">
            All changes <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>

      <div className="mt-8">
        {isLoading && (
          <div className="space-y-3" aria-hidden="true">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-14 rounded-lg bg-muted" />
            ))}
          </div>
        )}

        {!isLoading && grouped.length > 0 && (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {grouped.map((s) => {
              const meta = formatGroupedRevocationMeta(s);
              return (
                <li key={`${s.id}-${s.currentName}`}>
                  <Link
                    href={`/sponsor/${s.id}/${toSponsorSlug(s.currentName)}`}
                    className="flex min-h-14 flex-wrap items-center gap-3 bg-card px-5 py-3 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:flex-nowrap sm:gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{s.currentName}</p>
                      {meta && <p className="mt-0.5 truncate text-xs text-muted-foreground">{meta}</p>}
                    </div>
                    {s.routes.length > 1 && (
                      <span className="st-soft st-soft-neutral shrink-0">
                        {s.routes.length} routes
                      </span>
                    )}
                    <span className="st-soft st-soft-danger shrink-0">
                      <XCircle className="h-3 w-3" aria-hidden="true" />
                      Revoked
                    </span>
                    <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                      {s.removedAt ? formatRunDate(s.removedAt) : ""}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {!isLoading && grouped.length === 0 && (
          <p className="rounded-lg border border-border px-5 py-10 text-center text-sm text-muted-foreground">No revocations in the recent data.</p>
        )}
      </div>
    </Section>
  );
}
