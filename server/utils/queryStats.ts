import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import { logger } from "./logger";

/**
 * Counts database queries by the route or job that caused them and logs the totals once a
 * minute. The minutes with no line are the ones in which the database could sleep.
 */

const LOG_INTERVAL_MS = 60_000;
/** Bounds memory and log size if unexpected paths arrive. */
const MAX_SOURCES = 100;

type Source = { job?: string; req?: Request; insidePoolQuery?: boolean };
const context = new AsyncLocalStorage<Source>();
let counts = new Map<string, number>();

/** Route pattern when Express has matched one, else only the first path segment: no IDs or tokens. */
function sourceName(): string {
  const source = context.getStore();
  if (source?.job) return `job ${source.job}`;
  if (!source?.req) return "background";
  const { method, path } = source.req;
  const route = source.req.route as { path?: unknown } | undefined;
  if (typeof route?.path === "string") return `${method} ${route.path}`;
  const [first = "", second = ""] = path.split("/").filter(Boolean);
  return `${method} /${first === "api" ? `api/${second}` : first} (before route)`;
}

function record(name = sourceName()): void {
  const key = counts.has(name) || counts.size < MAX_SOURCES ? name : "other";
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function flushQueryStats(): { total: number; bySource: Record<string, number> } {
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  counts = new Map();
  return { total: sorted.reduce((sum, [, n]) => sum + n, 0), bySource: Object.fromEntries(sorted) };
}

export function asJob<T>(job: string, fn: () => T): T {
  return context.run({ job }, fn);
}

export function trackRequestQueries(req: Request, _res: Response, next: NextFunction): void {
  context.run({ req }, () => next());
}

type AnyFn = (...args: unknown[]) => unknown;
interface Queryable { query: AnyFn }
interface PoolLike extends Queryable { connect: AnyFn }

/** Wraps a pg-style pool. Transactions borrow a client directly, so clients are counted too. */
export function instrumentPool(target: object): void {
  const pool = target as PoolLike;
  const poolQuery = pool.query.bind(pool);
  const connect = pool.connect.bind(pool);
  const wrapped = new WeakSet<object>();

  const countClient = (client: Queryable): Queryable => {
    if (wrapped.has(client)) return client;
    wrapped.add(client);
    const clientQuery = client.query.bind(client);
    client.query = (...args) => {
      if (!context.getStore()?.insidePoolQuery) record();
      return clientQuery(...args);
    };
    return client;
  };

  pool.query = (...args) => {
    record();
    // The pool borrows a client for this same query; the flag stops it being counted again.
    return context.run({ ...context.getStore(), insidePoolQuery: true }, () => poolQuery(...args));
  };
  pool.connect = (...args) => {
    if (context.getStore()?.insidePoolQuery || typeof args[0] === "function") return connect(...args);
    return (connect() as Promise<Queryable>).then(countClient);
  };
}

/** The session store has its own connection pool, which instrumentPool() cannot see. */
export function countSessionStoreQueries(target: object): void {
  const store = target as Queryable;
  const query = store.query.bind(store);
  store.query = (...args) => {
    record(`session store (${sourceName()})`);
    return query(...args);
  };
}

export function startQueryStatsLog(): void {
  setInterval(() => {
    const stats = flushQueryStats();
    if (stats.total > 0) logger.info({ module: "QueryStats", ...stats }, "Database queries in the last minute");
  }, LOG_INTERVAL_MS).unref();
}
