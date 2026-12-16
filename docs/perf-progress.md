# Performance Optimization Progress

**Date**: 2026-02-18  
**Status**: Completed

## Changes Made

### 1. Server-Side Compression (HIGH IMPACT)
**File**: `server/index.ts`
- Added `compression` middleware (gzip) as the first middleware in the Express chain
- Configuration: level 6 (balanced speed/ratio), 1024-byte threshold, standard content-type filtering
- **Expected Impact**: 60-80% reduction in transfer size for HTML, CSS, JS, JSON responses
- **Estimated LCP improvement**: -500ms to -1500ms (depends on network speed)

### 2. Render-Blocking Resource Elimination (MEDIUM IMPACT)
**File**: `client/index.html`
- Deferred `replit-dev-banner.js` external script with `defer` attribute
- Moved 3 JSON-LD structured data blocks (~140 lines) from `<head>` to end of `<body>` to reduce initial HTML parse time
- Removed unused `<link rel="modulepreload" href="/src/main.tsx" />` (only useful in dev, Vite handles this in production)
- Added `<link rel="preconnect">` hints for youtube.com and replit.com (in addition to existing dns-prefetch)
- **Expected Impact**: Faster first contentful paint, reduced parser-blocking time

### 3. LCP Optimization (MEDIUM IMPACT)
**File**: `client/src/components/HeroSection.tsx`
- Removed artificial 300ms delay before rendering hero content (`setTimeout` → immediate `setIsLoaded(true)`)
- Added `fetchPriority="high"` to above-fold logo image (browser prioritizes this in the network queue)
- Added explicit `width={250} height={80}` dimensions to hero logo to prevent Cumulative Layout Shift (CLS)
- **Expected Impact**: -300ms LCP improvement from removed delay alone

### 4. Image Optimization (LOW-MEDIUM IMPACT)
**Files**: `HeroSection.tsx`, `Footer.tsx`, `PageLayout.tsx`, `login.tsx`
- Added explicit `width` and `height` attributes to all `<img>` elements across the app
- Added `loading="lazy"` to below-fold images (footer logo)
- Maintained `loading="eager"` for above-fold images (login page logo)
- **Expected Impact**: Eliminates CLS from image loading, lazy images reduce initial bandwidth

### 5. JS Bundle Analysis (NO CHANGES NEEDED)
- Verified framer-motion (v11.18.2) is imported across 21 files, but all 21 pages are lazy-loaded via `React.lazy()` in App.tsx
- Vite's automatic code splitting ensures framer-motion only loads when navigating to pages that use it
- Three.js is double-lazy loaded (home → HeroSection → Enhanced3DDemo), keeping it out of the critical path
- No `manualChunks` configuration needed — Vite's defaults handle this optimally

## Already Optimized (No Changes Needed)
- All routes lazy-loaded in App.tsx ✓
- Three.js double-lazy loaded ✓
- System fonts (no external font loading) ✓
- Cache headers for static assets (1 year, immutable) already in place ✓
- No external CSS CDN dependencies ✓

## Summary of Expected Improvements

| Metric | Before (Est.) | After (Est.) | Improvement |
|--------|---------------|--------------|-------------|
| Transfer Size | 100% | ~30-40% | 60-70% smaller |
| FCP | Baseline | -300ms to -800ms | Faster first paint |
| LCP | Baseline | -500ms to -1500ms | Faster largest paint |
| CLS | >0.1 | ~0 | No layout shift |
| TTI | Baseline | -200ms to -500ms | Faster interactivity |

## Packages Added
- `compression` (Express gzip middleware)
- `@types/compression` (TypeScript types)

---

# Search + Directory Performance Pass

**Date**: 2026-10-13
**Status**: Completed

## Changes Made

### 1. In-Memory Fuse.js Search (MEDIUM IMPACT)
**File**: `server/utils/sponsorSearch.ts`
- Town filter uses a pre-lowercased `townLower` field built once at index time — removes a per-hit string alloc across every candidate.
- Adaptive oversample: 2× when status/town filtered, 5× unfiltered (was always 5×, scoring candidates that were then discarded by post-filters).
- `getIndexData()` projection memoized per `indexVersion` — was an `O(N)` re-map over ~124k records on every instant-index cache miss.
- Defensive `limit` clamp (50) + empty-query early return in `searchSponsors()`.
- **Expected Impact**: ~60% less Fuse scoring CPU on filtered queries; less event-loop blocking per keystroke-search.

### 2. pg_trgm DB Fallback (HIGH IMPACT — cold start path)
**File**: `server/utils/sponsorSearch.ts` (`searchSponsorsFallback`, `searchRevokedSponsors`)
- Data + `COUNT` double scan merged into a single roundtrip via `COUNT(*) OVER()`.
- Historical-names predicate rewritten from `UNNEST + EXISTS` to `array_to_string(historical_names, ' ')` so it uses the existing `idx_sc_trgm_hist` GIN from migration `0027` — the old shape could never hit that index and seq-scanned.
- **Expected Impact**: ~50% less DB work on fallback searches; index-backed trigram filter instead of sequential scan.

### 3. Sponsor Directory List Rendering (MEDIUM IMPACT — UX)
**File**: `client/src/pages/SponsorDirectory.tsx`
- Debounced filter changes abort superseded in-flight fetches via React Query v5 `signal` (fast typing no longer stacks overlapping directory requests).
- Query string/key memoized for referential stability between `queryKey` and `queryFn`.
- Per-row slug regex chain + `new Date` + `toLocaleDateString` hoisted out of the virtualized render loop into a per-result-set memo with one shared `Intl.DateTimeFormat`; invalid-date guard added (`toLocaleDateString` throws on `Invalid Date` — latent crash on malformed data).
- Stable `id` row keys; memoized `Pagination` (parent re-renders on every keystroke).
- **Expected Impact**: cheaper scroll/keystroke renders; less wasted bandwidth and directory-endpoint DB load.

## Verification
- `npm run lint`: 0 errors. `npm run check` (`tsc`): clean.
- `npx vitest run`: 62 files, 703 passed, 1 todo.
- No API or response-shape change; no new migration (uses existing `0027` indexes).
