/**
 * effectiveRole: the role a user actually acts with.
 *
 * "owner" is DERIVED, never stored. users.role stays 'admin' (admin OTP login and boot
 * seeding both force it, and strict `role === 'admin'` checks elsewhere depend on it). An
 * admin whose email is in OWNER_EMAILS (comma separated; falls back to ADMIN_EMAIL when
 * OWNER_EMAILS is unset or empty) acts as 'owner'. If neither variable is set nobody is an
 * owner, so owner-only operations fail closed.
 *
 * Kept free of heavy imports (no storage, no logger) so it can be used anywhere and tested
 * without mocks.
 */

import type { AppRole } from "./roleGuard";

// Same rule as normalizeEmail in services/emailOtp.ts. Duplicated on purpose: importing that
// module would pull the OTP attempt store into every consumer of this file.
function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Lower-cased owner addresses. Reads the environment on every call so it is testable. */
export function getOwnerEmails(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const raw = env.OWNER_EMAILS?.trim() ? env.OWNER_EMAILS : env.ADMIN_EMAIL;
  return new Set(
    (raw ?? "")
      .split(",")
      .map((e) => normalizeEmail(e))
      .filter(Boolean),
  );
}

export function effectiveRole(
  user: { role?: string | null; email?: string | null } | null | undefined,
): AppRole | string {
  const stored = user?.role ?? "viewer";
  // A stored 'owner' is never trusted: ownership comes only from the environment.
  const base = stored === "owner" ? "admin" : stored;
  if (base === "admin" && user?.email && getOwnerEmails().has(normalizeEmail(user.email))) {
    return "owner";
  }
  return base;
}
