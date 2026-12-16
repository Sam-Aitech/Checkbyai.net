import { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { Bell, Loader2, Search, XCircle } from "lucide-react";
import { unwrapApiEnvelope } from "@/lib/apiEnvelope";
import { HOME_LEAD } from "@shared/homeCopy";
import { clientSearch, normaliseIndex, toSponsorSlug, type IndexEntry, type SponsorSearchResult } from "@/lib/sponsorSearch";
import { Button } from "@/components/ui/button";
import { Container, Section } from "@/components/layout/Section";
import Footer from "@/components/Footer";
import RegisterPulse from "@/components/home/RegisterPulse";
import HowItWorks from "@/components/home/HowItWorks";
import RecentChanges from "@/components/home/RecentChanges";
import PlanSummary from "@/components/home/PlanSummary";
import HomeFaq from "@/components/home/HomeFaq";

// The search index is cached at module level: one fetch per session, shared across re-renders.
let searchIndex: IndexEntry[] | null = null;
let indexFetching = false;

function preloadSearchIndex(): void {
  if (searchIndex !== null || indexFetching) return;
  indexFetching = true;
  fetch("/api/sponsors/search-index.json")
    .then((res) => res.json())
    .then((payload) => {
      searchIndex = normaliseIndex(payload);
    })
    .catch(() => {})
    .finally(() => {
      indexFetching = false;
    });
}

const monitorHref = (name: string) => `/sponsor-monitor?q=${encodeURIComponent(name)}&alert=1`;

function statusOf(r: SponsorSearchResult): { label: string; tone: string } {
  if (r.status === "NEWLY_GRANTED") return { label: "New", tone: "st-soft-info" };
  if (r.status === "ACTIVE") return { label: "Active", tone: "st-soft-success" };
  if (r.status === "GRACE_PERIOD") return { label: "Under review", tone: "st-soft-warning" };
  return { label: "Revoked", tone: "st-soft-danger" };
}

function ResultRow({ r, historical }: { r: SponsorSearchResult & { removedAt?: string | null }; historical?: boolean }) {
  const [, setLocation] = useLocation();
  const status = historical ? { label: "Revoked", tone: "st-soft-danger" } : statusOf(r);
  const detailHref = r.id ? `/sponsor/${r.id}/${toSponsorSlug(r.organisationName)}` : null;
  const meta = [r.townCity, r.route].filter(Boolean).join(" · ");
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        {detailHref ? (
          <Link href={detailHref} className="block truncate text-sm font-semibold text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {r.organisationName}
          </Link>
        ) : (
          <p className="truncate text-sm font-semibold text-foreground">{r.organisationName}</p>
        )}
        {meta && <p className="mt-0.5 truncate text-xs text-muted-foreground">{meta}</p>}
      </div>
      <span className={`st-soft ${status.tone}`}>{status.label}</span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setLocation(monitorHref(r.organisationName))}
        aria-label={`Monitor ${r.organisationName} for licence ${historical ? "restoration" : "changes"}`}
      >
        <Bell aria-hidden="true" />
        Monitor
      </Button>
    </li>
  );
}

export default function HeroSection() {
  const [, setLocation] = useLocation();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SponsorSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [historical, setHistorical] = useState<SponsorSearchResult[]>([]);
  const [historicalLoading, setHistoricalLoading] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const q = query.trim();

  const searchHistorical = async (term: string) => {
    setHistoricalLoading(true);
    setHistorical([]);
    try {
      const res = await fetch(`/api/sponsors/historical-search?q=${encodeURIComponent(term)}`);
      const data = unwrapApiEnvelope<{ results?: SponsorSearchResult[] }>(await res.json());
      if (res.ok) setHistorical(data.results || []);
    } catch {
      // Best-effort extra tier: stay quiet if it fails.
    } finally {
      setHistoricalLoading(false);
    }
  };

  useEffect(() => {
    preloadSearchIndex();
    // /?search=1 (linked from revoked-company pages) lands with the field focused.
    if (new URLSearchParams(window.location.search).get("search") === "1") {
      const t = setTimeout(() => {
        inputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        inputRef.current?.focus();
      }, 300);
      return () => clearTimeout(t);
    }
  }, []);

  // Search as you type once the index has loaded; the historical register is only asked when the live
  // one finds nothing, and debounced so typing does not fire a request per key.
  useEffect(() => {
    if (q.length < 3) {
      setHistorical([]);
      if (debounce.current) clearTimeout(debounce.current);
      return;
    }
    if (searchIndex === null) return;
    const found = clientSearch(searchIndex, q);
    setResults(found);
    setSearched(true);
    setLoading(false);
    if (debounce.current) clearTimeout(debounce.current);
    if (found.length === 0) debounce.current = setTimeout(() => searchHistorical(q), 600);
    else setHistorical([]);
  }, [q]);

  const submit = async () => {
    if (q.length < 3) return;
    if (searchIndex !== null) {
      const found = clientSearch(searchIndex, q);
      setResults(found);
      setSearched(true);
      if (found.length === 0) void searchHistorical(q);
      return;
    }
    // Index not loaded yet: ask the server.
    setLoading(true);
    setResults([]);
    setHistorical([]);
    setUnavailable(false);
    setSearched(true);
    try {
      const res = await fetch(`/api/sponsors/free-search?q=${encodeURIComponent(q)}`);
      const data = unwrapApiEnvelope<{ results?: SponsorSearchResult[] }>(await res.json());
      if (res.ok) {
        const found = data.results || [];
        setResults(found);
        if (found.length === 0) void searchHistorical(q);
      } else {
        setUnavailable(true);
      }
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  };

  const nothingFound = searched && !loading && !unavailable && !historicalLoading && results.length === 0 && historical.length === 0;
  const showPanel = loading || unavailable || nothingFound || results.length > 0 || historicalLoading || historical.length > 0;

  return (
    <div className="bg-background">
      <section className="bg-surface-inverse text-surface-inverse-foreground">
        <Container width="wide" className="py-14 sm:py-20 md:px-8">
          <div className="grid items-start gap-12 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
            <div>
              <h1 className="type-display max-w-2xl">Get notified when your sponsor's licence changes</h1>
              <p className="type-lead mt-6 max-w-xl text-surface-inverse-muted">{HOME_LEAD}</p>

              <div className="mt-10 max-w-xl">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <label htmlFor="hero-sponsor-search" className="sr-only">
                    Search any UK sponsor by employer name
                  </label>
                  <input
                    id="hero-sponsor-search"
                    type="text"
                    ref={inputRef}
                    placeholder="Search employers"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && submit()}
                    className="h-14 w-full rounded-lg border border-input bg-background pl-11 pr-28 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
                  />
                  <Button onClick={submit} disabled={q.length < 3 || loading} className="absolute right-2 top-1/2 -translate-y-1/2">
                    {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
                    Search
                  </Button>
                </div>
                <p className="mt-3 text-sm text-surface-inverse-muted">
                  Free search, no account needed. 124,000+ licensed sponsors on the official register.
                </p>

                {showPanel && (
                  <div className="mt-4 overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-lg">
                    {loading && (
                      <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground" role="status">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        Searching
                      </p>
                    )}
                    {unavailable && (
                      <p className="px-4 py-3 text-sm text-destructive" role="alert">
                        Search is temporarily unavailable. Please try again.
                      </p>
                    )}
                    {results.length > 0 && (
                      <>
                        <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground" role="status">
                          {results.length} match{results.length === 1 ? "" : "es"} for “{q}”
                        </p>
                        <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                          {results.map((r) => (
                            <ResultRow key={r.fingerprint} r={r} />
                          ))}
                        </ul>
                      </>
                    )}
                    {historicalLoading && (
                      <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground" role="status">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        Checking the historical register
                      </p>
                    )}
                    {historical.length > 0 && (
                      <>
                        <p className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs font-semibold text-foreground">
                          <XCircle className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                          Found in the historical register: licence revoked
                        </p>
                        <ul className="max-h-56 divide-y divide-border overflow-y-auto">
                          {historical.map((r) => (
                            <ResultRow key={r.fingerprint} r={r} historical />
                          ))}
                        </ul>
                      </>
                    )}
                    {nothingFound && (
                      <div className="space-y-3 px-4 py-4">
                        <p className="text-sm text-muted-foreground">No sponsors found for “{q}”. Try a different name.</p>
                        <Button variant="outline" size="sm" onClick={() => setLocation(monitorHref(q))}>
                          <Bell aria-hidden="true" />
                          Alert me about “{q.slice(0, 30)}” anyway
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <p className="mt-6 text-sm text-surface-inverse-muted">
                  Independent service, not affiliated with the Home Office or UKVI. Always confirm a status on GOV.UK.
                </p>
                <p className="mt-2 text-sm">
                  <Link
                    href="/cos-pricing"
                    className="rounded text-surface-inverse-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
                  >
                    Need to verify a Certificate of Sponsorship instead?
                  </Link>
                </p>
              </div>
            </div>

            <RegisterPulse />
          </div>
        </Container>
      </section>

      <HowItWorks />
      <RecentChanges />
      <PlanSummary />
      <HomeFaq />

      <Section tone="inverse" width="narrow" aria-labelledby="closing-title" className="text-center">
        <h2 id="closing-title" className="type-h2">
          Check your employer today
        </h2>
        <p className="type-body mx-auto mt-3 max-w-lg text-surface-inverse-muted">
          Search is free. If you want to hear about changes, Alert Pass is £29.99 a year.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Button
            variant="inverse"
            size="lg"
            onClick={() => {
              inputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
              inputRef.current?.focus();
            }}
          >
            <Search aria-hidden="true" />
            Search the register
          </Button>
          <Link
            href="/pricing"
            className="inline-flex min-h-11 items-center rounded px-3 text-sm font-medium text-surface-inverse-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
          >
            See plans
          </Link>
        </div>
      </Section>

      <Footer />
    </div>
  );
}
