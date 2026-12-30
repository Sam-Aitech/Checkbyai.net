/**
 * adminAudit: audit trail for admin mutations.
 *
 * Two cooperating pieces, one row per request in `admin_audit_log` (keyed by a request id
 * generated here; pino-http's req.id is a per-process counter and collides after a restart):
 *
 *  - `auditAdminMutations` (passive, mounted once in registerRoutes right after setupAuth):
 *    records every non-GET request to the admin surface when the response finishes.
 *    Fail-open: a failed write is logged, never surfaced to the admin.
 *
 *  - `auditBefore(action)` (route-level, AFTER requireRole and BEFORE the handler): writes an
 *    'intent' row first and refuses the request with 503 if that write fails (fail-closed), so a
 *    destructive action can never run unrecorded. The finish hook then completes the same row.
 *
 * Handlers that delete things should call `setAuditContext(res, { before, ... })` with the
 * state about to be lost.
 */

import crypto from "crypto";
import type { Request, RequestHandler, Response } from "express";
import { storage } from "../storage";
import { logger } from "../utils/logger";
import { getClientIp, hashIpAddress } from "../ipRateLimit";
import { effectiveRole } from "./effectiveRole";
import type { AdminAuditRecord } from "../repositories/adminAuditRepository";

const log = logger.child({ module: "AdminAudit" });

const AUDITED_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Unauthenticated, non-admin endpoints that live under /api/ops.
const UNAUDITED_PATHS = new Set(["/api/ops/client-error", "/api/ops/cron-ping", "/api/ops/cron-ping/alerts"]);

const MAX_BODY_BYTES = 4 * 1024;
const MAX_STATE_BYTES = 8 * 1024;
const MAX_STRING_CHARS = 500;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 50;
const SENSITIVE_KEY = /pass|secret|token|code|otp|key|authorization|card|cvc|stripe/i;
// Bodies that must never be stored, even redacted.
const OMIT_BODY_PATHS = [/\/billing\/configure-webhook\/?$/i];

type Json = Record<string, unknown>;

interface AuditState {
  requestId: string;
  startedAt: number;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  finalized: boolean;
}

export interface AuditContext {
  before?: Json;
  after?: Json;
  targetType?: string;
  targetId?: string;
  metadata?: Json;
}

// ── Which requests are audited ───────────────────────────────────────────────

/**
 * Express route matching is case-insensitive, so the path is lower-cased here:
 * `/API/ADMIN/...` must not slip past the audit.
 */
export function isAuditedRequest(method: string, rawPath: string): boolean {
  if (!AUDITED_METHODS.has(method.toUpperCase())) return false;
  const path = rawPath.toLowerCase().replace(/\/+$/, "");
  if (UNAUDITED_PATHS.has(path)) return false;
  return (
    path === "/metrics/reset" ||
    path.startsWith("/api/admin/") ||
    path.startsWith("/api/ops/") ||
    path.startsWith("/api/logs/")
  );
}

// ── Redaction ────────────────────────────────────────────────────────────────

function redact(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > MAX_STRING_CHARS ? `${value.slice(0, MAX_STRING_CHARS)}…` : value;
  }
  if (typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[depth-limit]";
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY_ITEMS).map((v) => redact(v, depth + 1));
  const out: Json = {};
  for (const [k, v] of Object.entries(value as Json)) {
    out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
  }
  return out;
}

/** Caps a serialised object; oversize values keep only their top-level key names. */
export function capJson(value: Json | undefined, maxBytes: number): Json | undefined {
  if (!value) return undefined;
  const size = Buffer.byteLength(JSON.stringify(value), "utf8");
  if (size <= maxBytes) return value;
  return { _truncated: true, bytes: size, keys: Object.keys(value).slice(0, 40) };
}

export function redactForAudit(body: unknown): Json | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  return capJson(redact(body, 0) as Json, MAX_BODY_BYTES);
}

// ── Request state ────────────────────────────────────────────────────────────

function safeIpHash(req: Request): string | null {
  try {
    return hashIpAddress(getClientIp(req));
  } catch {
    // IP_HASH_SALT unset: never block an admin action over a missing privacy salt.
    return null;
  }
}

function ensureState(req: Request, res: Response): AuditState {
  const existing = res.locals.audit as AuditState | undefined;
  if (existing) return existing;

  const user = (req as any).user as { id?: string; email?: string; role?: string } | undefined;
  const state: AuditState = {
    requestId: crypto.randomUUID(),
    startedAt: Date.now(),
    actorId: user?.id ?? null,
    actorEmail: user?.email ?? null,
    actorRole: user ? String(effectiveRole(user)) : null,
    finalized: false,
  };
  res.locals.audit = state;

  // Registered here, so exactly once, whichever of the two middlewares runs first.
  res.once("finish", () => finalize(req, res, state, false));
  res.once("close", () => finalize(req, res, state, !res.writableFinished));
  return state;
}

export function setAuditContext(res: Response, partial: AuditContext): void {
  const current = (res.locals.auditContext ?? {}) as AuditContext;
  res.locals.auditContext = {
    ...current,
    ...partial,
    before: capJson(partial.before ?? current.before, MAX_STATE_BYTES),
    after: capJson(partial.after ?? current.after, MAX_STATE_BYTES),
    metadata: { ...current.metadata, ...partial.metadata },
  } satisfies AuditContext;
}

function routePathOf(req: Request): string {
  const routePath = (req as any).route?.path;
  return typeof routePath === "string" ? `${req.baseUrl ?? ""}${routePath}` : req.path;
}

/** Pulls `:param` values out of the concrete path, so it does not depend on req.params surviving. */
function paramsFromPath(routePath: string, concretePath: string): string[] {
  const pattern = routePath.split("/");
  const actual = concretePath.split("/");
  const values: string[] = [];
  pattern.forEach((seg, i) => {
    if (seg.startsWith(":") && actual[i] !== undefined) {
      try {
        values.push(decodeURIComponent(actual[i]));
      } catch {
        values.push(actual[i]);
      }
    }
  });
  return values;
}

function targetTypeOf(routePath: string): string | undefined {
  const segs = routePath.split("/").filter(Boolean);
  let i = segs[0] === "api" ? 1 : 0;
  if (segs[i] === "admin" || segs[i] === "ops") i += 1;
  const seg = segs[i];
  return seg && !seg.startsWith(":") ? seg : undefined;
}

type Outcome = "intent" | "success" | "denied" | "failed";

function buildRecord(
  req: Request,
  res: Response,
  state: AuditState,
  outcome: Outcome,
  statusCode: number | null,
  aborted = false,
): AdminAuditRecord {
  const ctx = (res.locals.auditContext ?? {}) as AuditContext;
  const routePath = routePathOf(req);
  const concretePath = `${req.baseUrl ?? ""}${req.path}`;
  const action = String(res.locals.auditAction ?? `${req.method} ${routePath}`).slice(0, 200);
  const omitBody = OMIT_BODY_PATHS.some((re) => re.test(concretePath));

  return {
    requestId: state.requestId,
    actorId: state.actorId,
    actorEmail: state.actorEmail,
    actorRole: state.actorRole,
    action,
    method: req.method.toUpperCase().slice(0, 8),
    path: (req.originalUrl ?? concretePath).split("?")[0],
    targetType: ctx.targetType ?? targetTypeOf(routePath) ?? null,
    targetId: ctx.targetId ?? paramsFromPath(routePath, concretePath)[0] ?? null,
    outcome,
    statusCode,
    ipHash: safeIpHash(req),
    userAgent: req.get("user-agent")?.slice(0, 512) ?? null,
    beforeState: ctx.before ?? null,
    afterState: ctx.after ?? null,
    requestBody: omitBody ? null : (redactForAudit(req.body) ?? null),
    metadata: {
      ...ctx.metadata,
      durationMs: Date.now() - state.startedAt,
      ...(aborted ? { aborted: true } : {}),
    },
  };
}

function outcomeFor(status: number, aborted: boolean): Outcome {
  if (aborted) return "failed";
  if (status === 401 || status === 403) return "denied";
  if (status >= 200 && status < 400) return "success";
  return "failed";
}

function finalize(req: Request, res: Response, state: AuditState, aborted: boolean): void {
  if (state.finalized) return;
  state.finalized = true;
  try {
    const status = res.statusCode;
    // Anonymous 401s are not stored: anyone on the internet can trigger them. Log only.
    if (status === 401 && !state.actorId) {
      log.warn(
        { method: req.method, path: req.path, ipHash: safeIpHash(req) },
        "Unauthenticated attempt on admin surface",
      );
      return;
    }
    const record = buildRecord(req, res, state, outcomeFor(status, aborted), status, aborted);
    void Promise.resolve()
      .then(() => storage.logAdminAudit(record))
      .catch((err) => log.error({ err, action: record.action }, "Failed to write audit record"));
  } catch (err) {
    log.error({ err }, "Failed to build audit record");
  }
}

// ── Middleware ───────────────────────────────────────────────────────────────

/** Passive recorder. Mount once, after setupAuth (so req.user is populated), before routes. */
export const auditAdminMutations: RequestHandler = (req, res, next) => {
  if (isAuditedRequest(req.method, req.path)) ensureState(req, res);
  next();
};

/**
 * Fail-closed guard for destructive routes. Place AFTER requireRole(...) so unauthorised
 * callers never produce an intent row, and BEFORE the handler.
 */
export function auditBefore(action: string, opts: { targetType?: string } = {}): RequestHandler {
  return async (req, res, next) => {
    const state = ensureState(req, res);
    res.locals.auditAction = action;
    if (opts.targetType) setAuditContext(res, { targetType: opts.targetType });
    try {
      await storage.logAdminAudit(buildRecord(req, res, state, "intent", null));
      next();
    } catch (err) {
      log.error({ err, action }, "Intent write failed; refusing destructive action");
      res.status(503).json({ message: "Audit log unavailable; the action was not performed." });
    }
  };
}
