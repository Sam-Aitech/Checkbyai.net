import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Building2,
  Calendar,
  Loader2,
  PlusCircle,
  RefreshCw,
  Route,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { Link, useSearch } from "wouter";
import {
  describeSponsorChangeType,
  formatSponsorTransition,
  type SponsorChangeCategory,
  type SponsorChangeTone,
} from "@shared/sponsorChangeLabels";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import ArchitecturalHeroHeader from "@/components/layout/ArchitecturalHeroHeader";
import { Container } from "@/components/layout/Section";
import PageLayout from "@/components/PageLayout";
import SEOHead from "@/components/SEOHead";
import { cn } from "@/lib/utils";

interface SponsorChange {
  id: number;
  organisationName: string;
  changeType: string;
  previousValue: string | null;
  newValue: string | null;
  detectedAt: string;
  snapshotDate: string;
}

interface ChangesResponse {
  changes: SponsorChange[];
  grouped: Record<string, SponsorChange[]>;
  totalCount: number;
  totalPages?: number;
}

const TONE_SURFACE: Record<SponsorChangeTone, string> = {
  danger: "border-destructive/25 bg-destructive/5",
  warning: "border-warning/25 bg-warning/5",
  success: "border-success/25 bg-success/5",
  info: "border-info/25 bg-info/5",
  neutral: "border-border bg-card",
};

const TONE_ICON: Record<SponsorChangeTone, string> = {
  danger: "text-destructive",
  warning: "text-warning",
  success: "text-success",
  info: "text-info",
  neutral: "text-muted-foreground",
};

const TONE_BADGE: Record<SponsorChangeTone, string> = {
  danger: "st-soft-danger",
  warning: "st-soft-warning",
  success: "st-soft-success",
  info: "st-soft-info",
  neutral: "st-soft-neutral",
};

const CATEGORY_ICONS: Record<SponsorChangeCategory, LucideIcon> = {
  revoked: XCircle,
  downgraded: ArrowDown,
  upgraded: ArrowUp,
  added: PlusCircle,
  reinstated: RefreshCw,
  route: Route,
  other: Building2,
};

const FILTER_TABS: ReadonlyArray<{ value: "all" | SponsorChangeCategory; label: string }> = [
  { value: "all", label: "All changes" },
  { value: "revoked", label: "Revoked" },
  { value: "downgraded", label: "Under review & downgraded" },
  { value: "added", label: "Newly granted" },
  { value: "reinstated", label: "Reinstated" },
];

function ChangeCard({ change }: { change: SponsorChange }) {
  const desc = describeSponsorChangeType(change.changeType, change.previousValue, change.newValue);
  const Icon = CATEGORY_ICONS[desc.category];
  const transition = formatSponsorTransition(change.previousValue, change.newValue);

  return (
    <div className={cn("flex items-start gap-3.5 rounded-lg border p-4 transition-colors", TONE_SURFACE[desc.tone])}>
      <div className={cn("mt-0.5 shrink-0", TONE_ICON[desc.tone])}>
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-foreground">{change.organisationName}</span>
          <span className={cn("st-soft", TONE_BADGE[desc.tone])}>{desc.label}</span>
        </div>
        {transition && <p className="mt-1 text-xs font-medium text-muted-foreground">{transition}</p>}
        {change.detectedAt && (
          <p className="mt-1 text-xs text-muted-foreground">
            Detected{" "}
            {new Date(change.detectedAt).toLocaleString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
        )}
      </div>
    </div>
  );
}

export default function SponsorChanges() {
  const params = new URLSearchParams(useSearch());
  const rawPage = params.get("page") ?? "1";
  const page = /^[1-9]\d*$/.test(rawPage) ? Math.min(Number(rawPage), 100_000) : 1;
  const [filter, setFilter] = useState<"all" | SponsorChangeCategory>("all");

  const { data, isLoading, error } = useQuery<ChangesResponse>({
    queryKey: [`/api/sponsor-changes?page=${page}&limit=50`],
    refetchInterval: 60_000,
  });

  const sortedDates = useMemo(
    () => (data?.grouped ? Object.keys(data.grouped).sort((a, b) => b.localeCompare(a)) : []),
    [data?.grouped],
  );

  const filteredByDate = useMemo(() => {
    if (!data?.grouped) return [] as Array<{ dateKey: string; items: SponsorChange[] }>;
    return sortedDates
      .map((dateKey) => {
        const items = data.grouped[dateKey].filter((c) => {
          if (filter === "all") return true;
          return describeSponsorChangeType(c.changeType, c.previousValue, c.newValue).category === filter;
        });
        return { dateKey, items };
      })
      .filter((entry) => entry.items.length > 0);
  }, [data?.grouped, filter, sortedDates]);

  return (
    <PageLayout darkNav>
      <SEOHead
        title="UK Sponsor Licence Revocations Today | Live Register Updates | CheckByAI"
        description="Which UK sponsor licences were revoked today? See live changes from the Home Office register — additions, removals, downgrades — updated daily."
        canonicalUrl="https://checkbyai.net/sponsor-changes"
        ogTitle="Today's Sponsor Licence Changes | Who Lost Their Licence?"
        ogDescription="Live daily updates from the UK sponsor licence register. See which employers lost their licence today."
        breadcrumbs={[
          { name: "Home", url: "https://checkbyai.net/" },
          { name: "Sponsor Changes", url: "https://checkbyai.net/sponsor-changes" },
        ]}
        structuredData={{
          "@context": "https://schema.org",
          "@type": "WebPage",
          name: "UK Sponsor Licence Changes",
          description: "Track recent changes to the UK Home Office Register of Licensed Sponsors over the last 7 days.",
          url: "https://checkbyai.net/sponsor-changes",
          isPartOf: { "@type": "WebSite", name: "CheckByAI", url: "https://checkbyai.net" },
        }}
      />

      <ArchitecturalHeroHeader
        plate="s2"
        title="Sponsor Licence Changes"
        lead={
          <>
            Recent additions, revocations, reinstatements, and rating changes detected on the UK Home Office Register of Licensed Sponsors
            over the last 7 days. Data sourced from{" "}
            <a
              href="https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded text-surface-inverse-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
            >
              GOV.UK
            </a>
            .
          </>
        }
      />

      <Container className="py-10 sm:py-14">
        <div className="mx-auto max-w-4xl">
          <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter licence changes">
              {FILTER_TABS.map((tab) => {
                const active = filter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(tab.value)}
                    className={cn(
                      "min-h-10 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <span className="st-soft st-soft-info">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              Updated nightly
            </span>
          </div>

          {isLoading && (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="theme-card p-6 space-y-3">
                  <Skeleton className="h-6 w-48" />
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center">
              <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-destructive" aria-hidden="true" />
              <p className="text-sm text-foreground">Failed to load sponsor changes. Please try again shortly.</p>
            </div>
          )}

          {data && data.totalCount === 0 && !isLoading && (
            <div className="theme-card p-8 text-center">
              <Building2 className="mx-auto mb-3 h-10 w-10 text-muted-foreground" aria-hidden="true" />
              <h2 className="type-h3 text-foreground">No changes detected</h2>
              <p className="type-body mt-2 text-muted-foreground">
                No sponsor licence changes have been detected in the last 7 days. Changes typically appear on weeknights following Home
                Office updates.
              </p>
            </div>
          )}

          {data && data.totalCount > 0 && filteredByDate.length === 0 && !isLoading && (
            <div className="theme-card p-8 text-center">
              <p className="type-body text-muted-foreground">No changes on this page match the selected filter.</p>
              <Button variant="outline" size="sm" className="mt-4" onClick={() => setFilter("all")}>
                Show all changes
              </Button>
            </div>
          )}

          {data && filteredByDate.length > 0 && (
            <div className="space-y-6">
              <p className="text-sm text-muted-foreground">
                Showing {data.totalCount} recorded change{data.totalCount !== 1 ? "s" : ""} across {sortedDates.length} day
                {sortedDates.length !== 1 ? "s" : ""}
              </p>

              {filteredByDate.map(({ dateKey, items }) => {
                const formattedDate = new Date(`${dateKey}T00:00:00`).toLocaleDateString("en-GB", {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                });

                const summary = new Map<string, { label: string; tone: SponsorChangeTone; count: number }>();
                for (const c of items) {
                  const info = describeSponsorChangeType(c.changeType, c.previousValue, c.newValue);
                  const prev = summary.get(info.label);
                  if (prev) prev.count += 1;
                  else summary.set(info.label, { label: info.label, tone: info.tone, count: 1 });
                }

                return (
                  <section key={dateKey} className="theme-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/50 px-5 py-4">
                      <h2 className="type-h3 flex items-center gap-2 text-foreground">
                        <Calendar className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        {formattedDate}
                      </h2>
                      <div className="flex flex-wrap gap-1.5">
                        {Array.from(summary.values()).map((item) => (
                          <span key={item.label} className={cn("st-soft", TONE_BADGE[item.tone])}>
                            {item.label}: {item.count}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2.5 p-5">
                      {items.map((change) => (
                        <ChangeCard key={change.id} change={change} />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          )}

          {data && (
            <nav aria-label="Register pages" className="mt-8 flex items-center justify-between text-sm">
              {page > 1 ? (
                <Button asChild variant="outline" size="sm">
                  <a href={`/sponsor-changes?page=${page - 1}`}>Previous page</a>
                </Button>
              ) : (
                <span />
              )}
              <span className="font-medium text-muted-foreground">Page {page}</span>
              {page < (data.totalPages ?? 1) ? (
                <Button asChild variant="outline" size="sm">
                  <a href={`/sponsor-changes?page=${page + 1}`}>Next page</a>
                </Button>
              ) : (
                <span />
              )}
            </nav>
          )}

          <div className="theme-card mt-10 flex flex-col items-center justify-between gap-4 p-6 sm:flex-row">
            <div>
              <h2 className="type-h3 text-foreground">Watch a specific UK sponsor</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Receive an email, WhatsApp, or SMS digest when an employer on your watchlist changes status.
              </p>
            </div>
            <Button asChild>
              <Link href="/sponsor-monitor">Set up Sponsor Monitor</Link>
            </Button>
          </div>
        </div>
      </Container>
    </PageLayout>
  );
}
