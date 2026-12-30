# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| Latest (`main`) | ✅ Actively supported |
| Previous minor | ✅ Security patches only |
| Older versions | ❌ Not supported |

We strongly recommend always running the latest version.

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

We take security seriously at CheckByAI. If you've discovered a security vulnerability, we appreciate your help in responsibly disclosing it.

### How to Report

**Email:** security@checkbyai.net

Include as much of the following as possible:

- **Type of vulnerability** (e.g., XSS, SQL injection, authentication bypass, IDOR)
- **Component affected** (e.g., authentication, file upload, payment, admin panel)
- **Steps to reproduce** — exact steps to trigger the vulnerability
- **Proof of concept** — code, screenshots, or screen recording (if safe to share)
- **Potential impact** — what an attacker could achieve by exploiting this
- **Suggested fix** (optional, but appreciated)

### What to Expect

| Timeline | Action |
|----------|--------|
| **24 hours** | Acknowledgment of your report |
| **72 hours** | Initial assessment and severity classification |
| **7 days** | Status update and estimated fix timeline |
| **30–90 days** | Fix development, testing, and deployment |
| **After fix** | Public disclosure (coordinated with reporter) |

We will keep you informed throughout the process. We do not currently offer a bounty program, but we will acknowledge your contribution in the security advisory (unless you prefer to remain anonymous).

---

## Scope

### In Scope

The following are within scope for vulnerability reports:

- **Authentication & session management** — OTP flow, Google OAuth, session cookies
- **Authorization bypass** — accessing data/features without proper permissions
- **Injection attacks** — SQL, command, or template injection
- **File upload vulnerabilities** — malicious file execution, path traversal
- **Payment security** — Stripe webhook bypasses, credit fraud
- **Data exposure** — leaking PII, immigration documents, phone numbers
- **Admin panel access** — unauthorized access to admin routes
- **API rate limit bypasses** — circumventing OTP or search rate limits

### Out of Scope

The following are **not** in scope:

- Denial of Service (DoS/DDoS) attacks
- Social engineering or phishing attacks targeting CheckByAI staff
- Physical security attacks
- Vulnerabilities in third-party services we integrate with (report directly to them)
- Spam, clickjacking, or self-XSS without a realistic attack scenario
- Issues requiring physical access to a victim's device
- Outdated browser or OS versions not supported by current standards
- Reports from automated scanning tools without demonstrated impact

### Safe Harbour

We will not take legal action against researchers who:

- Report vulnerabilities in good faith and through proper channels
- Do not exploit the vulnerability beyond what is necessary to demonstrate impact
- Do not access, modify, or delete data that does not belong to them
- Do not disrupt our services or degrade user experience
- Do not violate any applicable laws

---

## Our Security Practices

### Authentication

- **Email OTP** — 6-digit codes with 10-minute expiry, cleared on use
- **Admin OTP** — Cloudflare Turnstile CAPTCHA required before sending (QA-011)
- **OTP comparison** — `crypto.timingSafeEqual()` to prevent timing attacks (SEC-004)
- **Google OAuth** — CSRF-protected with `state` parameter validation; callback URL configurable via `APP_URL` env var (SEC-027)
- **Admin access** — OTP-only (no passwords), email-verified admin identity; full UUID generation (SEC-019)
- **Session cookies** — `httpOnly`, `secure`, `sameSite: lax`, 7-day expiry; `SESSION_SECRET` validated at startup (SEC-011)
- **Session claims** — Atomic INSERT ... ON CONFLICT DO NOTHING (tryClaimSession) to prevent race conditions (SEC-028)
- **Compression** — Responses to `/api/auth/*` excluded from compression to mitigate BREACH-style attacks (SEC-024)
- **CAPTCHA** — Cloudflare Turnstile enforced on OTP issuance and public free-watch endpoints; legacy password login and registration endpoints are permanently retired (`410 Gone`); CSP includes `https://challenges.cloudflare.com` (QA-017)

### Data Protection

- **Phone numbers** — AES-256-GCM encrypted at application layer before storage
- **Immigration documents (COS)** — never stored; permanently deleted immediately after forensic analysis; only SHA-256 hash retained
- **Passwords** — we do not store passwords; authentication is OTP-only
- **Database connections** — TLS enforced via Neon PostgreSQL
- **Verification logs** — soft-delete (`deleted_at` column) preserves audit trail; all queries filter out soft-deleted rows (SEC-007, SEC-010)

### Network & Application Security

- **Rate limiting** — per-IP limits on OTP, search, file upload, admin, and Stripe key endpoints; 1-day IP cooldown on verifications (SEC-017, SEC-026)
- **Input validation** — Zod schema validation on all mutation endpoints
- **SQL injection** — Drizzle ORM with parameterized queries only
- **XSS prevention** — React JSX auto-escaping + strict production Content-Security-Policy (`script-src 'self' https://challenges.cloudflare.com`, `script-src-attr 'none'`, SHA-256 hashed inline styles)
- **Python sidecar isolation** — Loopback-bound by default (`127.0.0.1:8000`) and authenticated via constant-time `PYTHON_SIDECAR_SECRET` verification (fails closed in production if unset); 10MB upload limit and atomic `0600` temp files
- **Prototype pollution** — `express.urlencoded({ extended: false })` + `hasOwnProperty` guard on preference merges (QA-019)
- **File uploads** — MIME type enforcement (PDF only), 10MB size limit, temp-dir isolation, sanitized path resolution via `sanitizeUploadPath()` (SEC-001)
- **CSRF protection** — SameSite cookies + OAuth state parameter
- **HSTS** — `max-age=63072000; includeSubDomains; preload` for HSTS preload list eligibility (SEC-013)
- **Clocked cron** — Timing-safe comparison for cron secret to prevent timing attacks (SEC-003)
- **Redis** — Password-protected via `--requirepass` in docker-compose (QA-020)

### Dependency Management

- Dependencies are audited regularly with `npm audit`
- High/critical CVEs are patched within 48 hours of disclosure
- Security-related updates are applied independently of feature releases

### CI Dependency Audit Gate

- CI runs `npm run audit:all` as a required step of the `verify` job, before tests and build. It checks npm packages with `audit-ci`, and every Python package in `uv.lock` against GitHub's advisory database.
- The gate fails on **high** and **critical** vulnerabilities in either. It also fails when an audit cannot run, and says so instead of reporting a vulnerability.
- The gate only knows advisories already in those databases, which can lag a fix by weeks. Review Dependabot security notes as well; a green audit does not replace them.
- The Python audit has no allowlist. A high advisory without a fix needs an override, a replacement package, or a reviewed change to the gate.
- Low/moderate findings are visible in audit output but do not fail the workflow.
- No allowlist entries are active. `GHSA-mrhx-c7xc-m3w5` (zod before 4.6.6) was resolved on 2026-12-13 by removing Firecrawl, the only dependency that pulled in a vulnerable zod 3 copy. No zod override remains.
- Temporary npm exceptions must be tracked in `audit-ci.jsonc` allowlist entries with:
  - CVE reference
  - explicit business/risk acceptance reason
  - review date within 90 days
- When a new CVE alert appears:
  1. Validate whether a fixed package version is available and patch immediately.
  2. If no immediate patch is possible, add a temporary allowlist entry in `audit-ci.jsonc` with a short expiry review date and mitigation notes.
  3. Open/track remediation work and remove the allowlist entry as soon as a safe upgrade is available.
  4. Never leave expired allowlist entries unresolved — either remediate or formally renew risk acceptance with a new review date.

---

## Known Security Limitations & Accepted Risks

| Item | Risk | Mitigation |
|------|------|------------|
| No PostgreSQL Row Level Security | Application-layer access control only | All routes enforce `isAuthenticated`/`requireRole` middleware and owner-scoped queries |
| Session in PostgreSQL | Session fixation if DB is compromised | Session IDs are opaque; regenerated on authentication and destroyed on logout |
| Phone OTP verification | SIM swap attacks | Out-of-scope for current threat model; low-risk notification channel |

These are documented to be transparent — not to invite exploitation.

---

## Security Contacts

| Role | Contact |
|------|---------|
| Security reports | security@checkbyai.net |
| General enquiries | hello@checkbyai.net |
| Code of Conduct violations | conduct@checkbyai.net |

For encrypted communication, please request our PGP key by emailing security@checkbyai.net.

---

## Security Advisories

Past security advisories will be published at [GitHub Security Advisories](https://github.com/Sam-Aitech/Checkbyai.net/security/advisories) once a fix is released and the disclosure period has passed.
