# SEO Strategy

## In scope
- Public CheckByAI marketing, pricing, sponsor directory/detail/change pages, guides, API documentation, and static legal/trust documents.
- Search visibility, social sharing, AI retrieval, and source-provable WCAG 2.2 A/AA accessibility.

## Out of scope
- Authenticated verification history, customer/pro dashboards, administrative tools, checkout callbacks, and private receipts. Public verification entry/marketing copy remains in scope, not private document results.

## Target audience
- UK visa applicants, sponsored workers, employers, and advisers checking Certificate of Sponsorship risk signals and tracking licensed sponsor status.

## Primary topics
- UK sponsor licence monitoring and scheduled alerts; licensed sponsor register/search; fake CoS warning signs; Certificate of Sponsorship technical risk checks.

## Content strategy and trust
- Independent service, not affiliated with the Home Office; technical document-risk signals are not an official CoS genuineness determination or immigration advice.
- Public pricing has annual passes and monthly subscriptions. Avoid definitive authenticity promises or unsupported training-dataset claims in public or AI discovery copy.
- Both React guides and a separate four-article static /guides/ cluster exist. Review/consolidate legacy overlapping content rather than assuming each needs a separate search landing page.

## Rendering and crawler assumptions
- React/Vite frontend with Express SEO handlers: sponsor details have data-backed server HTML; the homepage and selected funnel routes have short server-rendered summaries. Other public routes rely on React for their main content, with crawler-specific metadata rewriting.
- Standalone public HTML files have independent heads and do not inherit the app shell's metadata/icons.
- Public pages should be discoverable and shareable by search, social, and AI retrieval crawlers; existing robots directives explicitly allow named AI crawlers.
- Deployment documentation places Cloudflare in front of traffic; actual edge bot settings cannot be established from source.
- Source-only review: no live crawling, edge verification, browser audits, or performance measurements.

## Dismissed categories
- None recorded.
