import { unwrapApiEnvelope } from "./apiEnvelope";

export interface AdminSessionUser {
  id: string;
  email: string;
  role: string;
  /** Cosmetic: the server enforces ownership on every route and answers 403 otherwise. */
  isOwner?: boolean;
}

/**
 * Reads the body of GET /api/auth/user for the admin page.
 *
 * That route replies with the `{ success, data }` envelope. Reading `.role` off the raw JSON is
 * always undefined, which sent every page reload of a valid admin session back to the login.
 * Returns null unless the user is an admin.
 */
export function parseAdminSession(body: unknown): { user: AdminSessionUser; isOwner: boolean } | null {
  const user = unwrapApiEnvelope<AdminSessionUser | null | undefined>(body);
  if (!user || typeof user !== "object" || user.role !== "admin") return null;
  return { user, isOwner: user.isOwner === true };
}
