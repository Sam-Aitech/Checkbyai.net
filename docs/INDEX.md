# checkbyai.net — Documentation Index
**Last Updated:** 2026-12-23

---

## Documents

| Document | Audience | Purpose |
|---|---|---|
| [PRD.md](PRD.md) | Product / Engineering | What the product does, user personas, feature requirements, success metrics |
| [TRD.md](TRD.md) | Engineering / Product | Technical requirement contract: system boundaries, requirement mapping, NFRs, integrations, acceptance traceability |
| [APP_FLOW.md](APP_FLOW.md) | Product / Engineering / Ops | End-to-end user, system, and operational flows including happy paths and exception paths |
| [UI_UX_BRIEF.md](UI_UX_BRIEF.md) | Product / Design / Engineering | UX principles, IA, screen priorities, interaction/error/accessibility patterns, responsive expectations |
| [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md) | Engineering | Full architecture, component deep-dives, data flows, external service integrations |
| [DATA_MODEL.md](DATA_MODEL.md) | Engineering / DB | All database tables, column definitions, relationships, encryption schema |
| [API_REFERENCE.md](API_REFERENCE.md) | Engineering / Frontend / Integration | All API endpoints, request/response shapes, auth requirements |
| [API_CONTRACT.md](API_CONTRACT.md) | Integration partners | Stable request/response contract for the public API surface |
| [ENV_REFERENCE.md](ENV_REFERENCE.md) | Engineering / Ops | Every environment variable: required vs optional, what breaks without it |
| [PYTHON_SIDECAR.md](PYTHON_SIDECAR.md) | Engineering / Ops | FastAPI sidecar: run/test commands, Node-facing endpoints, engine stub contract, dep rules, troubleshooting |
| [session-notes/](session-notes/) | Engineering | Archived session records (historical context only — not current state) |
| [SECURITY.md](SECURITY.md) | Engineering / Compliance | Threat model, authentication design, data protection, outstanding issues |
| [ARCHITECTURE_DECISIONS.md](ARCHITECTURE_DECISIONS.md) | Engineering | Why architectural choices were made (ADRs) |
| [RUNBOOK.md](RUNBOOK.md) | Ops / On-call | Day-2 operations: env setup, jobs, queues, incident response |
| [runbooks/](runbooks/README.md) | Ops / On-call | Per-job runbooks (sponsorMonitorJob, enrichmentSeed/Batch, jobAlertJob, notificationDrain) |
| [RELIABILITY_GATES.md](RELIABILITY_GATES.md) | Engineering / QA | Reliability gates and exit criteria |
| [PERFORMANCE_COST_HARDENING.md](PERFORMANCE_COST_HARDENING.md) | Engineering | Job budgets, cost controls, hardening rollout |
| [perf-baseline.md](perf-baseline.md) / [perf-progress.md](perf-progress.md) | Engineering | Measured performance baselines and optimization progress |
| [ENTERPRISE_EXECUTION_PLAN.md](ENTERPRISE_EXECUTION_PLAN.md) | Leadership / Engineering / Ops | CTO-approved hardening roadmap for enterprise readiness, delivery order, and exit criteria |
| [EXECUTION_PHASES_0_8.md](EXECUTION_PHASES_0_8.md) | Leadership / Engineering / PM | End-to-end program status from Phase 0 through Phase 8 (completed vs remaining, GitHub build plan) |
| [COS_CHECK_MIS.md](COS_CHECK_MIS.md) | Engineering | COS Check Metadata Inspector architecture, open-source baseline + remote forensic engine contract, type definitions |

Repo-root docs: [README.md](../README.md) · [DEVELOPMENT.md](../DEVELOPMENT.md) · [DEPLOYMENT.md](../DEPLOYMENT.md) · [CONTRIBUTING.md](../CONTRIBUTING.md) · [SECURITY.md](../SECURITY.md) (vulnerability policy — distinct from `docs/SECURITY.md`) · [CHANGELOG.md](../CHANGELOG.md) · [`.env.example`](../.env.example) (env source of truth)

---

## Quick Reference

### Two Products
| | Sponsor Licence Monitor | COS Check |
|---|---|---|
| **What** | Watches gov.uk sponsor register; alerts on changes | Forensically analyses a COS PDF for tampering |
| **Who** | Visa holders, HR teams, immigration advisers | Anyone verifying a COS document |
| **Pricing** | Alert Pass £29.99/yr or £4.99/mo · Alert Pass Pro £49.99/mo (see `server/scripts/seedProducts.ts`) | CoS Check £4.99 single (credit-based; Expert Review packages) |
| **Core table** | `sponsor_canonical` | `verification_results` |
| **Key job** | `sponsorMonitorJob.ts` at 00:30 UTC Mon-Fri | Inline per-request in `pdfAnalyzer.ts` (+ BullMQ `pdf-verify` worker when Redis is up) |

### Sponsor Monitor Pipeline (v2 — as of 2026-09)
```
Phase 1: discoverCsvUrl() → ensureTodaysArchive()   [qsv validate + 100k hard floor]
Phase 2: runCsvDiff(yesterday_fp.csv, today_fp.csv)  [csvdiff Go binary; gap-day → buildGapDayDiff()]
Phase 3: applyStateMachine(diff)                     [4-state + rename/grace: NEWLY_GRANTED/ACTIVE/GRACE_PERIOD/REMOVED_REVOKED]
Phase 4: notifyAffectedUsers() per change            [7 alertable change types, consolidated digest windows]
Phase 5: generateHeadline() + monitor_job_runs audit [isTest/isGapDay flags; job_locks advisory mutex]
```

### Key Files
| File | Role |
|---|---|
| `server/index.ts` | Boot, fail-fast env validation, security middleware, static/SSR serving |
| `server/routes.ts` | Route registry — actual route modules live in `server/routes/*.ts` |
| `server/utils/sponsorMonitorJob.ts` | Daily cron — orchestrates 5-phase pipeline |
| `server/utils/sponsorStateMachine.ts` | 4-state reconciliation engine (replaces reconcile()) |
| `server/utils/csvArchiver.ts` | Phase 1 — CSV download, qsv validation, archive registry |
| `server/utils/binaryRunner.ts` | Phase 2 — csvdiff binary wrapper |
| `server/utils/csvFingerprintBuilder.ts` | Fingerprinted CSV builder + fingerprint set loader |
| `server/utils/notificationDispatcher.ts` | Multi-channel notification delivery |
| `server/utils/sponsorSearch.ts` | In-memory Fuse.js search index |
| `server/utils/sponsorListFetcher.ts` | gov.uk CSV URL discovery + DTO types (SponsorChange, ChangeType) |
| `server/services/pdfAnalyzer.ts` | PDF forensic analysis engine |
| `server/services/cosAuthenticityChecker.ts` | COS Check Metadata Inspector — open-source PDF/XMP baseline + remote private engine adapter (`FORENSIC_ENGINE_URL`) |
| `server/services/aiService.ts` | AI provider abstraction + fallback chain |
| `server/utils/tierConfig.ts` | Subscription tier feature gates |
| `server/db.ts` | Neon PostgreSQL pool + Drizzle ORM |
| `shared/schema.ts` | Full database schema (source of truth) |
| `shared/sponsorChangeLabels.ts` | Canonical human-readable labels and semantic tones for sponsor licence change types |
| `client/src/lib/parallaxStageMath.ts` | Pure 5-chapter 4K parallax stage geometry, wipe windows, and QA URL parameter parser |
| `client/src/components/layout/ArchitecturalHeroHeader.tsx` | Shared dark-surface 4K architectural hero header for harmonized public subpages |
| `client/src/components/three/` | Interactive R3F 3D stages (`SponsorPulseLattice3D`, `CosForensicScanner3D`) with SVG fallbacks |
| `scripts/seed-migration-history.ts` | Prod cutover: records drifted migrations in `drizzle.__drizzle_migrations` (`npm run db:seed-history`) |

### Binary Dependencies
| Binary | Source | Used in |
|---|---|---|
| `qsv` (Rust) | dathere/qsv | csvArchiver.ts — validate + count |
| `csvdiff` (Go) | aswinkarthik/csvdiff | binaryRunner.ts — fingerprinted CSV diff |

### First-Time Deployment
On first deploy the `sponsor_canonical` table will be empty. The first nightly run (or manual trigger via `POST /api/admin/sponsor-monitor/run`) will automatically detect no yesterday archive and use `buildFirstRunDiff()` to seed `sponsor_canonical` with all current register records as `NEWLY_GRANTED`.

> **Note:** The old `POST /api/admin/migrate-canonical` and `POST /api/admin/sponsor-monitor/cleanup` routes now return **410 Gone** — they are no longer needed.

### Incident Response
Playbooks for common incidents:

| Incident | First check |
|---|---|
| Blank search results | `GET /api/admin/sponsor-monitor/status` — check `snapshotRecordCount` |
| Daily cron failed | `GET /api/admin/sponsor-monitor/job-history` — check `errorMessage` |
| Record count abort | Admin alert email received — check gov.uk CSV manually |
| Notifications not sent | `GET /api/admin/sponsor-monitor/notification-stats` — check failed counts |
| csvdiff binary missing | Job will fail at Phase 2 — install csvdiff binary |
| qsv binary missing | Phase 1 degrades gracefully — install qsv for full validation |

### Deprecated / Removed
| Item | Status | Replacement |
|---|---|---|
| `sponsor_list` DB table | **Dropped** 2026-09-26 (migration `0030_drop_sponsor_list.sql`) | `csv_archive` + `sponsor_canonical` |
| `reconcile()` function | Deleted | `applyStateMachine()` in sponsorStateMachine.ts |
| `downloadAndStreamSponsorList()` | @deprecated | `ensureTodaysArchive()` in csvArchiver.ts |
| Backup 4h cron | Removed | DB idempotency check in runJobCore() |
| Startup 15s catch-up | Removed | DB idempotency check in runJobCore() |
| `POST /api/admin/migrate-canonical` | 410 Gone | First-run auto-seeding via buildFirstRunDiff() |
| `POST /api/admin/sponsor-monitor/cleanup` | 410 Gone | No longer needed |
