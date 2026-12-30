import { lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  Bell,
  Check,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  Menu,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { HOME_LEAD } from "@shared/homeCopy";
import BrandLogo from "@/components/BrandLogo";
import Footer from "@/components/Footer";
import AlertDigestPreview from "@/components/home/AlertDigestPreview";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { ALERT_PLANS_ANNUAL, ALERT_PLANS_MONTHLY } from "@/lib/alertPlans";
import { unwrapApiEnvelope } from "@/lib/apiEnvelope";
import { formatActiveSponsorsCount, heroSearchReducer, initialHeroSearchState } from "@/lib/heroSearchState";
import { HOME_FAQ } from "@/lib/homeFaq";
import { buildHowItWorksSteps } from "@/lib/howItWorksCopy";
import { ACCOUNT_LINKS, LEGAL_LINKS, MY_CHECKS_LINK, NAV_GROUPS } from "@/lib/navigation";
import {
  computeStageState,
  parseParallaxUrlParams,
  type PlaneTransform,
  type SceneLayersState,
  type WipePlaneState,
} from "@/lib/parallaxStageMath";
import { formatGroupedRevocationMeta, groupRecentRevocations, type RawRevokedEntry } from "@/lib/recentRevocations";
import { formatRunDate } from "@/lib/registerDates";
import { createSearchIndexStore } from "@/lib/searchIndexStore";
import { clientSearch, toSponsorSlug, type SponsorSearchResult } from "@/lib/sponsorSearch";
import { STALE_TIMES } from "@/lib/queryDefaults";
import { cn } from "@/lib/utils";

const SponsorPulseLattice3D = lazy(() => import("@/components/three/SponsorPulseLattice3D"));
const CosForensicScanner3D = lazy(() => import("@/components/three/CosForensicScanner3D"));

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

// The search index is cached at module level: one fetch per session, shared across re-renders.
const searchIndexStore = createSearchIndexStore(() => fetch("/api/sponsors/search-index.json"));

const monitorHref = (name: string) => `/sponsor-monitor?q=${encodeURIComponent(name)}&alert=1`;
const trimFeatureTail = (feature: string) => feature.split(/\s+\u2014\s+/)[0];

const FREE_PLAN_FEATURES = [
  "Search any licensed UK sponsor",
  "View licence status, rating and route",
  "Weekly Friday email summary (1 employer)",
] as const;

function statusOf(r: SponsorSearchResult): { label: string; tone: string } {
  if (r.status === "NEWLY_GRANTED") return { label: "New", tone: "st-soft-info" };
  if (r.status === "ACTIVE") return { label: "Active", tone: "st-soft-success" };
  if (r.status === "GRACE_PERIOD") return { label: "Under review", tone: "st-soft-warning" };
  return { label: "Revoked", tone: "st-soft-danger" };
}

function describeLatestChange(c: LatestChange): string {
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
      return `changed status, detected ${date}`;
  }
}

function planeStyle(plane: PlaneTransform): CSSProperties {
  return {
    visibility: plane.visible ? "visible" : "hidden",
    opacity: plane.opacity,
    transform: `translate3d(${plane.txPct}%, ${plane.tyPct}%, 0) scale(${plane.scale})`,
    filter: plane.blurPx > 0.05 ? `blur(${plane.blurPx}px)` : "none",
    willChange: plane.visible ? "transform, opacity" : "auto",
  };
}

function wipeStyle(wipe: WipePlaneState): CSSProperties {
  return {
    visibility: wipe.visible ? "visible" : "hidden",
    transform: `translate3d(${wipe.txPct}%, ${wipe.tyPct}%, 0)`,
    willChange: wipe.visible ? "transform" : "auto",
  };
}

function chapterMaskStyle(sc: SceneLayersState): CSSProperties {
  const hasClip = sc.clipLeftPct > 0.01 || sc.clipTopPct > 0.01;
  return {
    visibility: sc.visible ? "visible" : "hidden",
    clipPath: hasClip ? `inset(${sc.clipTopPct}% 0% 0% ${sc.clipLeftPct}%)` : "none",
  };
}

function copyLayerStyle(sc: SceneLayersState): CSSProperties {
  return {
    opacity: sc.copyOpacity,
    transform: `translate3d(0, ${sc.copyTyPx}px, 0)`,
    pointerEvents: sc.copyInteractive ? "auto" : "none",
  };
}

function ResultRow({ r, historical }: { r: SponsorSearchResult & { removedAt?: string | null }; historical?: boolean }) {
  const [, setLocation] = useLocation();
  const status = historical ? { label: "Revoked", tone: "st-soft-danger" } : statusOf(r);
  const detailHref = r.id ? `/sponsor/${r.id}/${toSponsorSlug(r.organisationName)}` : null;
  const meta = [r.townCity, r.route].filter(Boolean).join(" · ");
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5">
      <div className="min-w-0 flex-1 basis-40">
        {detailHref ? (
          <Link
            href={detailHref}
            className="block truncate text-sm font-semibold text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {r.organisationName}
          </Link>
        ) : (
          <p className="truncate text-sm font-semibold text-foreground">{r.organisationName}</p>
        )}
        {meta && <p className="mt-0.5 truncate text-xs text-muted-foreground">{meta}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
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
      </div>
    </li>
  );
}

export default function HeroSection() {
  const [, setLocation] = useLocation();
  const { isAuthenticated, isPro, isAdmin } = useAuth();
  const hasDashboard = isPro || isAdmin;

  const initialUrlParams =
    typeof window !== "undefined"
      ? parseParallaxUrlParams(window.location.search)
      : { forcedP: null, screenshotMode: false, reducedMotion: false };

  const [scrollP, setScrollP] = useState<number>(initialUrlParams.forcedP ?? 0);
  const [pointer, setPointer] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [reducedMotion, setReducedMotion] = useState<boolean>(initialUrlParams.reducedMotion);
  const [screenshotMode] = useState<boolean>(initialUrlParams.screenshotMode);
  const [loaderHidden, setLoaderHidden] = useState<boolean>(initialUrlParams.screenshotMode);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const stageRootRef = useRef<HTMLDivElement | null>(null);
  const navDialogRef = useRef<HTMLDialogElement | null>(null);
  const faqDialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [query, setQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(searchIndexStore.current);
  const [searchState, dispatch] = useReducer(
    heroSearchReducer<SponsorSearchResult>,
    undefined,
    initialHeroSearchState<SponsorSearchResult>,
  );
  const q = query.trim();

  // Live register data queries
  const statsQuery = useQuery<NightlyStats>({
    queryKey: ["/api/sponsors/nightly-stats"],
    staleTime: 60 * 1000,
    refetchInterval: 3 * 60 * 1000,
    select: (res) => ((res as { data?: NightlyStats })?.data ?? (res as NightlyStats)) as NightlyStats,
  });

  const latestQuery = useQuery<LatestChange | null>({
    queryKey: ["/api/sponsors/latest-change"],
    staleTime: STALE_TIMES.INFREQUENT,
    select: (res) => (res as { data?: LatestChange | null })?.data ?? null,
  });

  const revokedQuery = useQuery<RawRevokedEntry[]>({
    queryKey: ["/api/sponsors/recently-revoked"],
    staleTime: 60 * 1000,
    refetchInterval: 3 * 60 * 1000,
    select: (res) => {
      const rows = (res as { data?: unknown })?.data ?? res;
      return Array.isArray(rows) ? (rows as RawRevokedEntry[]) : [];
    },
  });

  const stats = statsQuery.data;
  const statsReady = !statsQuery.isLoading && Boolean(stats?.lastRunDate);
  const sponsorCountText = formatActiveSponsorsCount(stats?.totalActive);
  const fmtStat = (n: number | undefined) => (statsReady && n !== undefined ? n.toLocaleString("en-GB") : "-");
  const latestChange = latestQuery.data?.companyName ? latestQuery.data : null;
  const groupedRevocations = revokedQuery.data ? groupRecentRevocations(revokedQuery.data).slice(0, 4) : [];
  const howItWorksSteps = buildHowItWorksSteps();
  const proPlan = ALERT_PLANS_MONTHLY.find((pl) => pl.packageType === "notification_pro");
  const featuredPaidPlans = [...ALERT_PLANS_ANNUAL, ...(proPlan ? [proPlan] : [])];

  // Reduced-motion media listener
  useEffect(() => {
    const urlCfg = parseParallaxUrlParams(window.location.search);
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(urlCfg.reducedMotion || mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Scroll & fine-pointer parallax controller
  useEffect(() => {
    const urlCfg = parseParallaxUrlParams(window.location.search);
    if (urlCfg.forcedP !== null) {
      setScrollP(urlCfg.forcedP);
      if (window.innerWidth < 768) {
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo(0, urlCfg.forcedP * maxScroll);
      }
      return;
    }

    let rafId = 0;
    const updateScroll = () => {
      rafId = 0;
      const track = trackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const scrollable = Math.max(1, track.offsetHeight - window.innerHeight);
      const nextP = Math.max(0, Math.min(1, -rect.top / scrollable));
      setScrollP(nextP);
    };

    const onScroll = () => {
      if (rafId === 0) rafId = window.requestAnimationFrame(updateScroll);
    };

    updateScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    const finePointer = window.matchMedia("(pointer: fine)").matches;
    const onPointerMove = (e: PointerEvent) => {
      if (!finePointer) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      setPointer({ x: nx, y: ny });
    };
    if (finePointer) window.addEventListener("pointermove", onPointerMove, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (finePointer) window.removeEventListener("pointermove", onPointerMove);
    };
  }, []);

  // Boot loader gate on Beat-0 visible images + document.fonts.ready + warm-decode offscreen 4K layers
  useEffect(() => {
    let cancelled = false;
    const root = stageRootRef.current;
    const allImgs = root ? Array.from(root.querySelectorAll<HTMLImageElement>("img.nb-layer-img")) : [];

    const visibleImgs = allImgs.filter((img) => {
      const cs = window.getComputedStyle(img);
      return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity || "1") > 0;
    });

    const waitImg = (img: HTMLImageElement) =>
      new Promise<void>((resolve) => {
        if (img.complete && img.naturalWidth > 0) {
          resolve();
          return;
        }
        const done = () => {
          img.removeEventListener("load", done);
          img.removeEventListener("error", done);
          resolve();
        };
        img.addEventListener("load", done);
        img.addEventListener("error", done);
      });

    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 4500));
    const fontsReady = document.fonts ? document.fonts.ready.then(() => undefined).catch(() => undefined) : Promise.resolve();

    void Promise.race([Promise.all([...visibleImgs.map(waitImg), fontsReady]), timeout]).then(() => {
      if (cancelled) return;
      setLoaderHidden(true);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (cancelled) return;
          document.body.id = "screenshot-ready";
          // Warm-decode remaining 4K textures asynchronously after initial frame settles
          for (const img of allImgs) {
            if (!visibleImgs.includes(img) && typeof img.decode === "function") {
              img.decode().catch(() => {});
            }
          }
        });
      });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const searchHistorical = async (term: string) => {
    dispatch({ type: "startHistorical" });
    try {
      const res = await fetch(`/api/sponsors/historical-search?q=${encodeURIComponent(term)}`);
      const data = unwrapApiEnvelope<{ results?: SponsorSearchResult[] }>(await res.json());
      if (res.ok) dispatch({ type: "historicalResults", results: data.results || [] });
      else dispatch({ type: "historicalSettled" });
    } catch {
      dispatch({ type: "historicalSettled" });
    }
  };

  useEffect(() => {
    let active = true;
    void searchIndexStore.load().then((index) => {
      if (active) setSearchIndex(index);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("search") === "1") {
      const t = setTimeout(() => {
        window.scrollTo({ top: 0, behavior: "smooth" });
        inputRef.current?.focus();
      }, 300);
      return () => clearTimeout(t);
    }
  }, []);

  useEffect(() => {
    if (q.length < 3) {
      if (debounce.current) clearTimeout(debounce.current);
      dispatch({ type: "reset" });
      return;
    }
    if (searchIndex === null) return;
    const found = clientSearch(searchIndex, q);
    dispatch({ type: "liveResults", results: found });
    if (debounce.current) clearTimeout(debounce.current);
    if (found.length === 0) debounce.current = setTimeout(() => searchHistorical(q), 600);
    // searchIndex is a dependency so text typed before the index arrives is searched once it does.
  }, [q, searchIndex]);

  const submit = async () => {
    if (q.length < 3) {
      inputRef.current?.focus();
      return;
    }
    if (searchIndex !== null) {
      const found = clientSearch(searchIndex, q);
      dispatch({ type: "liveResults", results: found });
      if (found.length === 0) void searchHistorical(q);
      return;
    }
    dispatch({ type: "startServerSearch" });
    try {
      const res = await fetch(`/api/sponsors/free-search?q=${encodeURIComponent(q)}`);
      const data = unwrapApiEnvelope<{ results?: SponsorSearchResult[] }>(await res.json());
      if (res.ok) {
        const found = data.results || [];
        dispatch({ type: "liveResults", results: found });
        if (found.length === 0) void searchHistorical(q);
      } else {
        dispatch({ type: "serverUnavailable" });
      }
    } catch {
      dispatch({ type: "serverUnavailable" });
    }
  };

  const scrollToCoverSearch = useCallback(() => {
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
    setTimeout(() => {
      inputRef.current?.focus();
    }, 350);
  }, [reducedMotion]);

  const openModal = (dlg: HTMLDialogElement | null) => {
    if (dlg && !dlg.open) dlg.showModal();
  };
  const closeModal = (dlg: HTMLDialogElement | null) => {
    if (dlg?.open) dlg.close();
  };

  const stage = computeStageState(scrollP, pointer, reducedMotion);
  const { results, historical, loading, historicalLoading, searched, unavailable } = searchState;
  const nothingFound = searched && !loading && !unavailable && !historicalLoading && results.length === 0 && historical.length === 0;
  const showPanel = q.length >= 3 && (loading || unavailable || nothingFound || results.length > 0 || historicalLoading || historical.length > 0);
  const isLightChrome = stage.topChromeTone === "light";

  return (
    <div ref={stageRootRef} className="overflow-x-clip bg-surface-inverse text-surface-inverse-foreground">
      {/* Deterministic boot loader (hidden immediately in ?screenshot=1 mode) */}
      <div
        id="stage-loader"
        aria-hidden="true"
        className={cn(
          "fixed inset-0 z-50 flex items-center justify-center bg-surface-inverse transition-opacity duration-300",
          screenshotMode && "hidden",
          loaderHidden ? "pointer-events-none opacity-0 invisible" : "opacity-100",
        )}
      >
        <BrandLogo variant="dark" size="lg" />
      </div>

      {/* Bar-free transparent corner chrome: hidden at p = 0 so opening 4K frame lands unobstructed */}
      <header
        data-top-chrome
        inert={!stage.topChromeVisible ? true : undefined}
        style={{
          opacity: stage.topChromeVisible ? 1 : 0,
          visibility: stage.topChromeVisible ? "visible" : "hidden",
          pointerEvents: stage.topChromeVisible ? "auto" : "none",
        }}
        className={cn(
          "fixed inset-x-0 top-0 z-40 flex items-center justify-between gap-2 px-3 py-2.5 transition-opacity duration-200 md:bg-transparent md:px-10 md:py-0 md:pt-7 md:backdrop-blur-none",
          isLightChrome
            ? "border-b border-border/60 bg-background/90 backdrop-blur md:border-b-0"
            : "border-b border-surface-inverse-border/60 bg-surface-inverse/90 backdrop-blur md:border-b-0",
        )}
      >
        <button
          type="button"
          onClick={scrollToCoverSearch}
          aria-label="CheckByAI home - return to top"
          className={cn(
            "inline-flex min-h-10 shrink-0 items-center rounded-lg px-2 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 md:min-h-11 md:px-2.5 md:py-1.5",
            isLightChrome
              ? "bg-card/90 text-foreground shadow-sm backdrop-blur focus-visible:ring-primary"
              : "bg-surface-inverse/80 text-surface-inverse-foreground backdrop-blur focus-visible:ring-surface-inverse-accent",
          )}
        >
          <BrandLogo variant={isLightChrome ? "light" : "dark"} size="sm" />
        </button>

        <div className="flex shrink-0 items-center gap-1.5 md:gap-2.5">
          {hasDashboard ? (
            <Button asChild size="sm" variant={isLightChrome ? "default" : "inverse"} className="px-2.5 md:px-3">
              <Link href="/pro-dashboard">
                <LayoutDashboard className="hidden sm:inline-block" aria-hidden="true" />
                Dashboard
              </Link>
            </Button>
          ) : (
            <Button asChild size="sm" variant={isLightChrome ? "default" : "inverse"} className="px-2.5 md:px-3">
              <Link href="/pricing">
                <Bell className="hidden sm:inline-block" aria-hidden="true" />
                Get alerts
              </Link>
            </Button>
          )}
          <button
            type="button"
            onClick={() => openModal(navDialogRef.current)}
            aria-label="Open site directory"
            className={cn(
              "inline-flex min-h-10 items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold shadow-sm backdrop-blur transition-colors focus-visible:outline-none focus-visible:ring-2",
              isLightChrome
                ? "border-border bg-card/95 text-foreground hover:bg-muted focus-visible:ring-primary"
                : "border-surface-inverse-border bg-surface-inverse/90 text-surface-inverse-foreground hover:border-surface-inverse-muted focus-visible:ring-surface-inverse-accent",
            )}
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
            <span>Menu</span>
          </button>
        </div>
      </header>

      {/* 5-Chapter 4K Scroll Track + Fixed Viewport Cinema Stage */}
      <div ref={trackRef} className="nb-scroll-track">
        <div className="nb-viewport-stage">
          {/* ── CHAPTER 1 (p 0.00..0.20): London Twilight Cover + Z-Sandwiched Monolith + Live Search ── */}
          <section
            aria-label="Search the UK sponsor licence register"
            style={chapterMaskStyle(stage.scenes.s1)}
            className="nb-chapter z-10"
          >
            <div className="nb-stage-16x9">
              <img src="/assets/layers/s1-scene-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s1.scene)} />
              <div
                aria-hidden="true"
                className="cover-title"
                style={{
                  visibility: stage.coverWordmark.visible ? "visible" : "hidden",
                  opacity: stage.coverWordmark.opacity,
                  transform: `translate3d(${stage.coverWordmark.txPct}%, ${stage.coverWordmark.tyPct}%, 0) scale(${stage.coverWordmark.scale})`,
                }}
              >
                CHECKBYAI
              </div>
              <img src="/assets/layers/s1-mid-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s1.mid)} />
              <img src="/assets/layers/s1-near-3840.webp" alt="" aria-hidden="true" className="nb-layer-img nb-layer-near-mobile-hide" style={planeStyle(stage.scenes.s1.near)} />
            </div>

            <div className="nb-copy-layer" style={copyLayerStyle(stage.scenes.s1)}>
              <div className="mx-auto flex h-full max-w-7xl items-start px-5 md:px-10 md:pt-[8.5dvh]">
                <div className="w-full max-w-xl min-w-0">
                  <h1 className="type-display nb-hero-h1 max-w-xl text-surface-inverse-foreground">
                    Get notified when your sponsor's licence changes
                  </h1>
                  <p className="mt-3 max-w-lg text-sm leading-relaxed text-surface-inverse-foreground sm:text-base">
                    {HOME_LEAD}
                  </p>

                  <div className="mt-5 max-w-lg">
                    <div className="flex flex-col gap-2.5 sm:relative sm:block">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <label htmlFor="hero-sponsor-search" className="sr-only">
                          Search any UK sponsor by employer name
                        </label>
                        <input
                          id="hero-sponsor-search"
                          type="text"
                          ref={inputRef}
                          placeholder="Search UK employers"
                          autoComplete="off"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && submit()}
                          className="h-12 w-full rounded-lg border border-input bg-background pl-11 pr-4 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent sm:pr-32"
                        />
                      </div>
                      <Button
                        onClick={submit}
                        className="w-full sm:absolute sm:right-1.5 sm:top-1/2 sm:w-auto sm:-translate-y-1/2"
                      >
                        {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
                        Search
                      </Button>
                    </div>

                    <p className="mt-2.5 text-xs text-surface-inverse-foreground sm:text-sm">
                      Free search, no account needed. {sponsorCountText || "124,000+"} licensed sponsors on the official register.
                    </p>

                    {showPanel && (
                      <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-lg">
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
                            <ul className="max-h-52 divide-y divide-border overflow-y-auto">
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
                            <ul className="max-h-44 divide-y divide-border overflow-y-auto">
                              {historical.map((r) => (
                                <ResultRow key={r.fingerprint} r={r} historical />
                              ))}
                            </ul>
                          </>
                        )}
                        {nothingFound && (
                          <div className="space-y-3 px-4 py-3.5">
                            <p className="text-sm text-muted-foreground">No sponsors found for “{q}”. Try a different name.</p>
                            <Button variant="outline" size="sm" onClick={() => setLocation(monitorHref(q))}>
                              <Bell aria-hidden="true" />
                              Alert me about “{q.slice(0, 30)}” anyway
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-surface-inverse-muted">
                      <span>Independent service, not affiliated with the Home Office or UKVI.</span>
                      <Link
                        href="/cos-pricing"
                        className="inline-flex items-center gap-1 rounded text-sm font-medium text-surface-inverse-foreground underline-offset-4 hover:text-surface-inverse-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
                      >
                        Verify a Certificate of Sponsorship PDF
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* ── CHAPTER 2 (p 0.14..0.42): Register Observatory + Live Telemetry + 3D UK Lattice ── */}
          <section
            aria-labelledby="observatory-heading"
            style={chapterMaskStyle(stage.scenes.s2)}
            className="nb-chapter z-11"
          >
            <div className="nb-stage-16x9">
              <img src="/assets/layers/s2-scene-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s2.scene)} />
              <img src="/assets/layers/s2-mid-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s2.mid)} />
              <img src="/assets/layers/s2-near-3840.webp" alt="" aria-hidden="true" className="nb-layer-img nb-layer-near-mobile-hide" style={planeStyle(stage.scenes.s2.near)} />
            </div>

            <div className="nb-copy-layer" style={copyLayerStyle(stage.scenes.s2)}>
              <div className="mx-auto grid h-full max-w-7xl items-center gap-8 px-5 md:grid-cols-[1.08fr_0.92fr] md:px-14">
                <div className="max-w-lg rounded-xl border border-surface-inverse-border bg-surface-inverse/90 p-6 backdrop-blur-md">
                  <h2 id="observatory-heading" className="nb-chapter-h2 text-surface-inverse-foreground">
                    Every published register update tracked overnight
                  </h2>
                  <p className="mt-2.5 text-sm leading-relaxed text-surface-inverse-muted">
                    {statsReady && stats?.lastRunDate
                      ? `Last checked ${formatRunDate(stats.lastRunDate).toLowerCase()}. We compare the full GOV.UK worker and temporary worker lists each weeknight around 00:30 UTC.`
                      : "We compare the full GOV.UK worker and temporary worker lists each weeknight around 00:30 UTC so status shifts surface early."}
                  </p>

                  <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-surface-inverse-border pt-4">
                    <div>
                      <dt className="text-xs text-surface-inverse-muted">Active licensed sponsors</dt>
                      <dd className="mt-1 text-2xl font-bold tabular-nums text-surface-inverse-foreground">{fmtStat(stats?.totalActive)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-surface-inverse-muted">Revoked, last 12 months</dt>
                      <dd className="mt-1 text-2xl font-bold tabular-nums text-surface-inverse-foreground">{fmtStat(stats?.revokedLast12Months)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-surface-inverse-muted">New in last run</dt>
                      <dd className="mt-1 text-xl font-bold tabular-nums text-surface-inverse-foreground">{fmtStat(stats?.addedCount)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-surface-inverse-muted">Revoked in last run</dt>
                      <dd className="mt-1 text-xl font-bold tabular-nums text-surface-inverse-foreground">{fmtStat(stats?.removedCount)}</dd>
                    </div>
                  </dl>

                  {latestChange && (
                    <p className="mt-4 border-t border-surface-inverse-border pt-3 text-xs leading-relaxed text-surface-inverse-foreground">
                      <span className="font-semibold text-surface-inverse-accent">Latest detection: </span>
                      <Link
                        href={`/sponsor/${latestChange.companyId}/${toSponsorSlug(latestChange.companyName)}`}
                        className="font-semibold text-surface-inverse-foreground hover:text-surface-inverse-accent"
                      >
                        {latestChange.companyName}
                      </Link>{" "}
                      {describeLatestChange(latestChange)}.
                    </p>
                  )}

                  <div className="mt-5 flex flex-wrap gap-3">
                    <Button asChild variant="inverse" size="sm">
                      <Link href="/sponsor-changes">
                        See all licence changes <ArrowRight aria-hidden="true" />
                      </Link>
                    </Button>
                    <Button asChild variant="outline" size="sm" className="border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground hover:bg-surface-inverse-border">
                      <Link href="/sponsors">Browse directory</Link>
                    </Button>
                  </div>
                </div>

                <div className="max-w-md md:justify-self-end md:pb-12">
                  <Suspense fallback={<div className="h-64 rounded-xl border border-surface-inverse-border bg-surface-inverse/90" />}>
                    <SponsorPulseLattice3D
                      totalActive={stats?.totalActive}
                      revokedLast12Months={stats?.revokedLast12Months}
                      active={stage.scenes.s2.visible}
                      reducedMotion={reducedMotion}
                    />
                  </Suspense>
                </div>
              </div>
            </div>
          </section>

          {/* ── CHAPTER 3 (p 0.36..0.62): Daylight Alabaster Studio + 3-Step Protection + Alert Digest Preview ── */}
          <section
            aria-labelledby="how-it-works-title"
            style={chapterMaskStyle(stage.scenes.s3)}
            className="nb-chapter z-12 text-foreground"
          >
            <div className="nb-stage-16x9">
              <img src="/assets/layers/s3-scene-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s3.scene)} />
              <img src="/assets/layers/s3-mid-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s3.mid)} />
              <img src="/assets/layers/s3-near-3840.webp" alt="" aria-hidden="true" className="nb-layer-img nb-layer-near-mobile-hide" style={planeStyle(stage.scenes.s3.near)} />
            </div>

            <div className="nb-copy-layer" style={copyLayerStyle(stage.scenes.s3)}>
              <div className="mx-auto grid h-full max-w-7xl items-center gap-6 px-5 md:grid-cols-[1.12fr_0.88fr] md:px-12">
                <div className="max-w-xl">
                  <h2 id="how-it-works-title" className="nb-chapter-h2 text-foreground">
                    The Home Office does not warn sponsored workers
                  </h2>
                  <p className="mt-2.5 text-sm leading-relaxed text-foreground sm:text-base">
                    A revoked licence can put the visas of its sponsored workers at risk. We watch the public register so you hear about a
                    change when it appears there.
                  </p>

                  <div className="mt-5 grid gap-3">
                    {howItWorksSteps.map((step) => (
                      <div key={step.title} className="rounded-lg border border-border bg-card p-4 shadow-sm">
                        <h3 className="text-sm font-bold text-foreground">{step.title}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">{step.body}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="max-w-md md:justify-self-end md:pb-12">
                  <AlertDigestPreview />
                </div>
              </div>
            </div>
          </section>

          {/* ── CHAPTER 4 (p 0.56..0.80): Forensic Vault + Grouped Revocations + 3D CoS Forensic X-Ray ── */}
          <section
            aria-labelledby="forensic-vault-title"
            style={chapterMaskStyle(stage.scenes.s4)}
            className="nb-chapter z-13"
          >
            <div className="nb-stage-16x9">
              <img src="/assets/layers/s4-scene-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s4.scene)} />
              <img src="/assets/layers/s4-mid-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s4.mid)} />
              <img src="/assets/layers/s4-near-3840.webp" alt="" aria-hidden="true" className="nb-layer-img nb-layer-near-mobile-hide" style={planeStyle(stage.scenes.s4.near)} />
            </div>

            <div className="nb-copy-layer" style={copyLayerStyle(stage.scenes.s4)}>
              <div className="mx-auto grid h-full max-w-7xl items-center gap-6 px-5 md:grid-cols-[1.05fr_0.95fr] md:px-14">
                <div className="max-w-lg rounded-xl border border-surface-inverse-border bg-surface-inverse/92 p-5 backdrop-blur-md sm:p-6">
                  <h2 id="forensic-vault-title" className="nb-chapter-h2 text-surface-inverse-foreground">
                    Recent revocations and document risk checks
                  </h2>
                  <p className="mt-2 text-xs leading-relaxed text-surface-inverse-muted sm:text-sm">
                    Track the latest removals from the Home Office register, or verify a Certificate of Sponsorship PDF for technical
                    tampering signals before submitting a visa application.
                  </p>

                  <div className="mt-4 overflow-hidden rounded-lg border border-surface-inverse-border bg-surface-inverse">
                    {groupedRevocations.length > 0 ? (
                      <ul className="divide-y divide-surface-inverse-border">
                        {groupedRevocations.map((entry) => {
                          const meta = formatGroupedRevocationMeta(entry);
                          return (
                            <li key={`${entry.id}-${entry.currentName}`}>
                              <Link
                                href={`/sponsor/${entry.id}/${toSponsorSlug(entry.currentName)}`}
                                className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-surface-inverse-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-surface-inverse-accent"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-semibold text-surface-inverse-foreground sm:text-sm">
                                    {entry.currentName}
                                  </p>
                                  {meta && <p className="truncate text-xs text-surface-inverse-muted">{meta}</p>}
                                </div>
                                <span className="st-soft st-soft-danger shrink-0">Revoked</span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="px-4 py-5 text-xs text-surface-inverse-muted">
                        Nightly register removals appear here after each weeknight GOV.UK diff.
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <Button asChild variant="inverse" size="sm">
                      <Link href="/cos-pricing">
                        <ShieldCheck aria-hidden="true" />
                        Check a CoS PDF
                      </Link>
                    </Button>
                    <Button asChild variant="outline" size="sm" className="border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground hover:bg-surface-inverse-border">
                      <Link href="/sponsor-changes">
                        All revocations <ArrowRight aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                </div>

                <div className="max-w-md md:justify-self-end md:pb-10">
                  <Suspense fallback={<div className="h-64 rounded-xl border border-surface-inverse-border bg-surface-inverse/90" />}>
                    <CosForensicScanner3D active={stage.scenes.s4.visible} reducedMotion={reducedMotion} />
                  </Suspense>
                </div>
              </div>
            </div>
          </section>

          {/* ── CHAPTER 5 (p 0.80..1.00): Twilight Horizon Finale + Balanced 3-Tier Plans + Modals ── */}
          <section
            aria-labelledby="plans-finale-title"
            style={chapterMaskStyle(stage.scenes.s5)}
            className="nb-chapter z-14"
          >
            <div className="nb-stage-16x9">
              <img src="/assets/layers/s5-scene-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s5.scene)} />
              <img src="/assets/layers/s5-mid-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={planeStyle(stage.scenes.s5.mid)} />
              <img src="/assets/layers/s5-near-3840.webp" alt="" aria-hidden="true" className="nb-layer-img nb-layer-near-mobile-hide" style={planeStyle(stage.scenes.s5.near)} />
            </div>

            <div className="nb-copy-layer" style={copyLayerStyle(stage.scenes.s5)}>
              <div className="mx-auto flex h-full max-w-6xl flex-col justify-center px-5 md:px-12 md:pb-[7dvh]">
                <div className="text-center">
                  <h2 id="plans-finale-title" className="nb-chapter-h2 text-surface-inverse-foreground">
                    Searching is free. Alerts start at £29.99 a year.
                  </h2>
                  <p className="mx-auto mt-2 max-w-2xl text-xs text-surface-inverse-muted sm:text-sm">
                    Alert Pass auto-renews and you can cancel anytime in Account. Monthly (£4.99) and free weekly Friday summaries are also
                    available.
                  </p>
                </div>

                <div className="mt-5 grid gap-4 md:grid-cols-3">
                  <article className="flex flex-col rounded-xl border border-surface-inverse-border bg-surface-inverse/95 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-surface-inverse-foreground">Free Register Search</h3>
                      <span className="st-soft st-soft-neutral">Free</span>
                    </div>
                    <p className="mt-2.5 flex items-baseline gap-1">
                      <span className="text-2xl font-bold tabular-nums text-surface-inverse-foreground">£0</span>
                      <span className="text-xs text-surface-inverse-muted">/forever</span>
                    </p>
                    <ul className="mt-3.5 flex-1 space-y-2">
                      {FREE_PLAN_FEATURES.map((f) => (
                        <li key={f} className="flex items-start gap-2 text-xs text-surface-inverse-foreground">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                    <Button asChild variant="outline" size="sm" className="mt-4 w-full border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground hover:bg-surface-inverse-border">
                      <Link href="/sponsor-monitor">Free Friday watch</Link>
                    </Button>
                  </article>

                  {featuredPaidPlans.map((plan) => {
                    const isYearly = plan.packageType === "alert_pass_yearly";
                    const href = plan.packageType === "notification_pro" ? "/pricing?billing=monthly&plan=pro" : "/pricing?billing=annual";
                    return (
                      <article
                        key={plan.packageType}
                        className={cn(
                          "flex flex-col rounded-xl border bg-surface-inverse/95 p-5",
                          isYearly ? "border-surface-inverse-accent shadow-lg" : "border-surface-inverse-border",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-base font-bold text-surface-inverse-foreground">{plan.name}</h3>
                          {isYearly && <span className="st-soft st-soft-info">Best value</span>}
                        </div>
                        <p className="mt-2.5 flex items-baseline gap-1">
                          <span className="text-2xl font-bold tabular-nums text-surface-inverse-foreground">{plan.price}</span>
                          <span className="text-xs text-surface-inverse-muted">{plan.period}</span>
                        </p>
                        <ul className="mt-3.5 flex-1 space-y-2">
                          {plan.features.slice(0, 4).map((feature) => (
                            <li key={feature} className="flex items-start gap-2 text-xs text-surface-inverse-foreground">
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                              <span>{trimFeatureTail(feature)}</span>
                            </li>
                          ))}
                        </ul>
                        <Button asChild variant={isYearly ? "inverse" : "outline"} size="sm" className={cn("mt-4 w-full", !isYearly && "border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground hover:bg-surface-inverse-border")}>
                          <Link href={href} aria-label={`Get ${plan.name}`}>
                            Get {plan.name}
                          </Link>
                        </Button>
                      </article>
                    );
                  })}
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <Button variant="inverse" size="sm" onClick={scrollToCoverSearch}>
                    <Search aria-hidden="true" />
                    Search the register
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openModal(faqDialogRef.current)}
                    className="border-surface-inverse-border bg-surface-inverse/95 text-surface-inverse-foreground hover:bg-surface-inverse-border"
                  >
                    <HelpCircle aria-hidden="true" />
                    Common questions
                  </Button>
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="border-surface-inverse-border bg-surface-inverse/95 text-surface-inverse-foreground hover:bg-surface-inverse-border"
                  >
                    <Link href="/pricing">Compare all plans</Link>
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {/* ── PHYSICAL ONE-WAY 4K TRANSITION WIPE LAYERS ── */}
          <div className="nb-wipe-layer" aria-hidden="true">
            <div className="nb-stage-16x9">
              <img src="/assets/layers/w23-pier-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={wipeStyle(stage.wipes.pier23)} />
              <img src="/assets/layers/w34-parapet-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={wipeStyle(stage.wipes.parapet34)} />
              <img src="/assets/layers/w45-door-left-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={wipeStyle(stage.wipes.doorLeft45)} />
              <img src="/assets/layers/w45-door-right-3840.webp" alt="" aria-hidden="true" className="nb-layer-img" style={wipeStyle(stage.wipes.doorRight45)} />
            </div>
          </div>
        </div>
      </div>

      {/* Closing architectural footer below scroll track (also accessible via Menu dialog) */}
      <div className="relative z-30 border-t border-surface-inverse-border bg-surface-inverse">
        <Footer />
      </div>

      {/* Native <dialog> Modal 1: Site Directory & Account Navigation */}
      <dialog
        ref={navDialogRef}
        aria-label="Site navigation directory"
        onClick={(e) => {
          if (e.target === navDialogRef.current) closeModal(navDialogRef.current);
        }}
        className="nb-dialog"
      >
        <div className="max-h-[84dvh] overflow-y-auto p-6 sm:p-8">
          <div className="flex items-center justify-between border-b border-surface-inverse-border pb-4">
            <BrandLogo variant="dark" size="md" />
            <button
              type="button"
              onClick={() => closeModal(navDialogRef.current)}
              aria-label="Close navigation directory"
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-surface-inverse-border text-surface-inverse-foreground hover:bg-surface-inverse-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-6 grid gap-6 sm:grid-cols-3">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <h2 className="type-caption uppercase text-surface-inverse-accent">{group.label}</h2>
                <ul className="mt-3 space-y-2.5">
                  {group.links.map((item) => {
                    const Anchor = item.href.startsWith("/guides/") ? "a" : Link;
                    return (
                      <li key={item.href}>
                        <Anchor
                          href={item.href}
                          onClick={() => closeModal(navDialogRef.current)}
                          className="block rounded-md py-1 text-sm font-semibold text-surface-inverse-foreground hover:text-surface-inverse-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
                        >
                          {item.label}
                          {item.desc && <span className="mt-0.5 block text-xs font-normal text-surface-inverse-muted">{item.desc}</span>}
                        </Anchor>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-surface-inverse-border pt-5">
            <div className="flex flex-wrap gap-4 text-xs text-surface-inverse-muted">
              {LEGAL_LINKS.map((legal) => (
                <a key={legal.href} href={legal.href} className="hover:text-surface-inverse-foreground">
                  {legal.label}
                </a>
              ))}
            </div>
            <div className="flex flex-wrap gap-2.5">
              {isAuthenticated ? (
                <>
                  <Button asChild variant="outline" size="sm" className="border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground">
                    <Link href={MY_CHECKS_LINK.href} onClick={() => closeModal(navDialogRef.current)}>
                      {MY_CHECKS_LINK.label}
                    </Link>
                  </Button>
                  {hasDashboard ? (
                    <Button asChild variant="inverse" size="sm">
                      <Link href="/pro-dashboard" onClick={() => closeModal(navDialogRef.current)}>
                        My dashboard
                      </Link>
                    </Button>
                  ) : (
                    ACCOUNT_LINKS.map((acc) => (
                      <Button key={acc.href} asChild variant="inverse" size="sm">
                        <Link href={acc.href} onClick={() => closeModal(navDialogRef.current)}>
                          {acc.label}
                        </Link>
                      </Button>
                    ))
                  )}
                </>
              ) : (
                <>
                  <Button asChild variant="outline" size="sm" className="border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground">
                    <Link href="/login" onClick={() => closeModal(navDialogRef.current)}>
                      Sign in
                    </Link>
                  </Button>
                  <Button asChild variant="inverse" size="sm">
                    <Link href="/pricing" onClick={() => closeModal(navDialogRef.current)}>
                      Get alerts
                    </Link>
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </dialog>

      {/* Native <dialog> Modal 2: Common Questions (FAQ) */}
      <dialog
        ref={faqDialogRef}
        aria-labelledby="faq-dialog-title"
        onClick={(e) => {
          if (e.target === faqDialogRef.current) closeModal(faqDialogRef.current);
        }}
        className="nb-dialog"
      >
        <div className="max-h-[84dvh] overflow-y-auto p-6 sm:p-8">
          <div className="flex items-center justify-between border-b border-surface-inverse-border pb-4">
            <h2 id="faq-dialog-title" className="type-h2 text-surface-inverse-foreground">
              Common questions
            </h2>
            <button
              type="button"
              onClick={() => closeModal(faqDialogRef.current)}
              aria-label="Close common questions"
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-surface-inverse-border text-surface-inverse-foreground hover:bg-surface-inverse-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <dl className="mt-5 divide-y divide-surface-inverse-border">
            {HOME_FAQ.map((item) => (
              <div key={item.id} className="py-4">
                <dt className="text-sm font-bold text-surface-inverse-foreground sm:text-base">{item.q}</dt>
                <dd className="mt-2 text-xs leading-relaxed text-surface-inverse-muted sm:text-sm">{item.a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </dialog>
    </div>
  );
}
