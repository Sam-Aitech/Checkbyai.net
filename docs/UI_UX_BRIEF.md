# UI/UX Brief
# checkbyai.net
**Version:** 1.3 | **Status:** Live | **Last Updated:** 2026-12-23

> **2026-09-16 production UX audit remediation (P0/P1):** verdicts fail closed to `inconclusive` (never unknown→Fake); confidence shown as "model certainty N/100 in this verdict"; Home Office separation at every decision point; Free = 1 watch + next-morning digest stated identically on cards, banners, empty states and settings; weeknight ~00:30 UTC + digest timing replaces "moment/real-time"; paused watches listed; intake validates size/type inline with `role=alert`; checkout CTAs expose amount/order ref/retry. See `CHANGELOG.md [Unreleased]`.

---

## 1. Product UX Principles

1. **Clarity over density:** show critical compliance risk status first.
2. **Trust and transparency:** explain outcomes and confidence signals clearly.
3. **Actionability:** every key result state should present a next action.
4. **Consistency:** shared interaction patterns across Sponsor Monitor and COS Check.
5. **Operational resilience:** surface recoverable errors with clear user guidance.

---

## 2. IA and Navigation Model

| Area | Purpose | Primary User Type |
|---|---|---|
| Public marketing/auth | Product education and entry into authenticated experience | Visitor |
| Sponsor Monitor | Search sponsors, manage watches, view status and alerts | Authenticated user |
| COS Check | Upload document, run analysis, review findings | Authenticated user |
| Account/billing/preferences | Manage identity, subscription, notification channels | Authenticated user |
| Admin/operations | Monitor jobs, incidents, and platform operational state | Admin/operator |

Navigation model should prioritize product separation (Sponsor Monitor vs COS Check) with a stable account/settings surface and role-gated admin access.

---

## 3. Screen Inventory and Priority

| Priority | Screen Group | Notes |
|---|---|---|
| P0 | Authentication and session recovery | Required for all protected workflows |
| P0 | Sponsor search + watch management | Core compliance-monitoring workflow |
| P0 | COS upload + result summary | Core document-verification workflow |
| P1 | Notification preferences and delivery settings | Required for effective alerting |
| P1 | Billing/subscription management | Required for entitlement and conversion |
| P1 | Admin run status + incident views | Required for operational control |
| P2 | Historical trend/reporting extensions | Nice-to-have once P0/P1 are stable |

---

## 4. Interaction and Validation Patterns

### 4.1 Interaction Patterns
- Use explicit loading, success, and failure states for all async actions.
- Preserve context on failures (do not clear user input on recoverable errors).
- Use progressive disclosure for advanced/technical details.

### 4.2 Validation and Error Patterns
- Validate input client-side for immediate feedback and server-side for authority.
- Present error messages in plain language, with technical detail only where useful.
- Use consistent error envelopes aligned with [API_REFERENCE.md](API_REFERENCE.md#10-error-response-format).

### 4.3 Accessibility Baseline
- Keyboard navigable primary workflows (auth, watch management, COS submission).
- Semantic labels and readable status text for assistive technologies.
- Color is not the sole status signal; pair with iconography/text.

---

## 5. Content Tone and Messaging

- Tone: professional, calm, and compliance-focused.
- Avoid alarmist language; communicate risk with factual precision.
- For critical states (e.g., sponsor removed/revoked), use clear urgency and next-step guidance.
- Keep legal/compliance phrasing consistent with product and security documentation.

---

## 5a. Visual System (public funnel & harmonized subpages)

Applies to the nav, footer, home, `/pricing`, `/cos-pricing`, `/login`, `/technology`, `/sponsors`, `/sponsor-changes`, `/sponsor/:id`, `/about`, `/api-docs`, and public guide/utility pages (enforced by `tests/unit/designRules.test.ts` and `tests/subpageHarmonization.test.ts`). Source of truth: `client/src/index.css` (tokens, type scale, `.nb-*` parallax stage), `client/src/components/layout/Section.tsx`, `client/src/components/layout/ArchitecturalHeroHeader.tsx`, `client/src/lib/navigation.ts`.

- **Direction:** "register grade" architectural precision. The CheckByAI midnight-indigo (`--surface-inverse`), alabaster (`--background`), cobalt (`--primary`), and emerald (`--success`) palette is preserved across both 4K photographic plates and semantic UI cards.
- **4K multi-plane homepage & 3D stages:** The homepage (`HeroSection.tsx` + `parallaxStageMath.ts`) runs a 5-chapter fixed 16:9 parallax stage using 3840x2160 WebP plates (`client/public/assets/layers/`), bar-free corner chrome hidden at `p = 0`, native `<dialog>` navigation/FAQ sheets, vertical stacking on mobile (`<768px`), and full `prefers-reduced-motion` support. Chapters 2 and 4 embed React Three Fiber 3D telemetry (`SponsorPulseLattice3D.tsx`) and CoS forensic X-ray (`CosForensicScanner3D.tsx`) views, each with an accessible SVG fallback when WebGL is unavailable.
- **Subpage continuity:** Primary marketing and directory routes (`/pricing`, `/cos-pricing`, `/technology`, `/sponsors`, `/sponsor-changes`, `/about`, `/api-docs`) share `ArchitecturalHeroHeader` (`darkNav`, dimmed 4K architectural plate, single `<h1>`).
- **Colour:** indigo (`--primary`) is the only interactive colour on light surfaces. Emerald means success or active status, never a CTA. Red and amber are status only. No purple, teal or gray decoration. Use tokens, never raw palette classes or hex values.
- **Ink surface:** hero, dark nav, architectural headers, footer and closing band use `surface-inverse`. On it, links and focus rings use `surface-inverse-accent` (indigo is only 1.95:1 on ink), and the primary action is `Button variant="inverse"`.
- **Contrast is tested:** every text pair at 4.5:1 and functional boundaries at 3:1 (`tests/unit/designTokens.test.ts`), complemented by multi-viewport Playwright pixel-contrast audits and `npm run test:e2e:mobile`. `--border` and `--surface-inverse-border` are decorative and exempt. Do not lighten the gradient stops.
- **Type:** Public Sans (self-hosted). Use the named roles `type-display`, `type-h1`, `type-h2`, `type-h3`, `type-lead`, `type-body`, `type-caption`; do not set heading size per page. One h1 per page, no skipped levels. Sentence case headings.
- **Shape:** one control radius for every button and input; pills are for status badges only. Borders over shadows. No glow, shimmer, glass or gradient text.
- **Motion:** no infinite decorative loops; respect reduced motion.
- **Proof:** use live register data. Do not use testimonials that cannot be verified.
- **Claims:** prices, plan names, digest times and the refund window come from `alertPlans.ts`, `planTiers.ts` and `RETURN_POLICY`, and are asserted by `tests/unit/planFacts.test.ts`. The home H1 and crawler copy come from `shared/homeCopy.ts`.
- **Enforcement:** `client/src/lib/designRules.ts` scans the in-scope files listed in `tests/unit/designRules.test.ts` and `tests/subpageHarmonization.test.ts`; a page joins those lists when it is brought onto the system.

---

## 6. Mobile and Responsive Expectations

- P0 workflows (auth, sponsor search/watch, COS submission/results) must be fully usable on mobile.
- Navigation must collapse without hiding critical actions.
- Tables/lists should use responsive patterns (stacked rows, horizontal scroll with sticky labels where needed).
- Forms should minimize required typing and support touch-friendly controls.

---

## 7. Cross-Document References

- [PRD.md](PRD.md)
- [TRD.md](TRD.md)
- [APP_FLOW.md](APP_FLOW.md)
- [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md)
- [DATA_MODEL.md](DATA_MODEL.md)
- [API_REFERENCE.md](API_REFERENCE.md)
- [SECURITY.md](SECURITY.md)
- [ENTERPRISE_EXECUTION_PLAN.md](ENTERPRISE_EXECUTION_PLAN.md)
- [EXECUTION_PHASES_0_8.md](EXECUTION_PHASES_0_8.md)

---

## 8. Governance

| Field | Value |
|---|---|
| Owner | Product Design + Product Manager |
| Review Cadence | Monthly and before major UI release milestones |
| Update Rule | If any linked source doc changes UX-relevant flows, requirements, or constraints, update this UI/UX Brief in the same PR |

