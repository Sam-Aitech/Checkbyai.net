import connectPgSimple from "connect-pg-simple";
import session from "express-session";
import { countSessionStoreQueries } from "./queryStats";
import { SESSION_TTL_MS } from "./sessionSecurity";

type PgStore = InstanceType<ReturnType<typeof connectPgSimple>>;
let store: PgStore | null = null;

/** One store, and so one connection pool, shared by HTTP sessions and the Socket.IO gateway. */
export function getSessionStore(): PgStore {
  if (!store) {
    const PgSession = connectPgSimple(session);
    store = new PgSession({
      conString: process.env.DATABASE_URL,
      createTableIfMissing: false,
      ttl: SESSION_TTL_MS / 1000, // seconds
      tableName: "sessions",
      // The built-in timer queried every ~15 minutes and kept the database awake. Expired
      // sessions are ignored on read, so the nightly job can remove them (pruneExpiredSessions).
      pruneSessionInterval: false,
    });
    countSessionStoreQueries(store);
  }
  return store;
}

export function pruneExpiredSessions(): Promise<void> {
  return new Promise((resolve, reject) => {
    getSessionStore().pruneSessions((err?: unknown) => {
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve();
    });
  });
}
