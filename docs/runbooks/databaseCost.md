# Runbook: database compute cost

Neon suspends the database after 5 minutes without a query, so what matters is how often it is
**woken**, not how many queries run. One query every 4 minutes costs the same as being always on.

## What to look at

The app logs `Database queries in the last minute` with counts by route or job. A minute with no
line had no queries. `session store (...)` is the login session table, which has its own connections.

## Rules that keep it asleep

- Background checks belong in `server/utils/hourlyMaintenance.ts` (minute 15, shared with the
  enrichment batch). Do not add a new timer that queries the database.
- `GET /api/health` and `/api/health/sponsor-monitor` never query it. The database check is the
  authenticated `GET /api/ops/cron-ping/health`, which returns 503 when the database is down.
- Pages must not poll nightly data (`tests/unit/nightlyDataPolling.test.ts`).
- Expired sessions are removed by the nightly register job only.

## One-off SQL (review, then run by hand)

Sessions that outlive the 7-day limit. Expect 0: the cookie expiry already set the right value.

```sql
SELECT count(*) FROM sessions WHERE expire > now() + interval '7 days 1 hour';
UPDATE sessions SET expire = now() + interval '7 days' WHERE expire > now() + interval '7 days 1 hour';
```

Uploaded PDFs left from a time when Redis was connected. They are customer documents, and the
hourly sweep now runs only while the queue is available, so check once:

```sql
SELECT count(*), min(created_at) FROM pdf_verify_uploads;
-- If any are older than a day:
DELETE FROM pdf_verify_uploads WHERE created_at < now() - interval '1 day';
```
