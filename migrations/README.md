# Migrations

`meta/_journal.json` was missing until 2026-08-24, so `npm run db:migrate` was
non-functional and Drizzle never tracked which of `0001`–`0023` actually ran.
`0001`–`0023` are kept on disk as historical record but are **not** referenced
by the journal — they are superseded by `0024_catchup.sql`, which was generated
via `drizzle-kit generate` as a full diff between the original `0000` snapshot
and current `shared/schema.ts`. It is purely additive (no DROP/ALTER-DROP
statements) and creates every table/column/index the app expects but that
never had a corresponding migration (`sponsor_canonical`, `job_locks`,
`daily_digest`, `paid_submissions`, etc.).

## Fresh environment (new DB)

`npm run db:migrate` applies journal entries `0000` + `0024`–`0036` in order.
All journaled migrations are idempotent (`IF NOT EXISTS` / `IF EXISTS` /
`DO … EXCEPTION WHEN duplicate_*`), so re-running is always safe.

## Existing production DB (drift cutover)

Production grew its schema via boot-time DDL (`applyDataFixbacks()` in
`server/index.ts`) while `drizzle.__drizzle_migrations` stayed empty, so an
unseeded `db:migrate` would re-apply everything. Two layers make the cutover
safe (both run automatically in `start:with-migrate`, which Docker uses):

1. **Seed** — `npm run db:seed-history` (`scripts/seed-migration-history.ts`
   `--execute`) checks each journal entry's expected objects against the live
   DB and inserts tracking rows `(hash = sha256 of file bytes,
   created_at = journal when)` only for fully-present entries. Anything
   missing stays pending. Dry-run first any time:
   `npx tsx scripts/seed-migration-history.ts` (default mode writes nothing).
2. **Idempotent SQL** — every journaled migration tolerates already-existing
   objects, so partially-drifted entries self-heal when migrate applies them.

Manual cutover (one-off, with prod `DATABASE_URL`):

```sh
npx tsx scripts/seed-migration-history.ts              # inspect plan
npx tsx scripts/seed-migration-history.ts --execute    # write tracking rows
npm run db:migrate                                     # apply leftovers
```

Notes:

- The seed hashes use drizzle-orm's exact algorithm; `tests/seed-migration-history.test.ts`
  asserts byte-equality against drizzle-orm's own `readMigrationFiles`, plus
  CHECKS coverage of every created object and a ban on `CONCURRENTLY` /
  `ADD … IF NOT EXISTS` (invalid PG syntax) in journaled files.
- `0030_drop_sponsor_list` drops the legacy `sponsor_list` table via migrate
  on DBs that still have it (the seed leaves that entry pending there).
- `0031_cos_review_state` adds the CoS review lifecycle columns on
  `verification_results` (`review_state`, `pending_reason`, `disclosure_tier`,
  `viewed_at`, `needs_more_info`) and `users.single_credits`. **Apply it before
  deploying code that selects these columns** (`start:with-migrate` does).
- `0033_admin_audit_log` creates the append-only `admin_audit_log` table (no foreign
  keys, so history survives user deletion). It is deliberately **not** in the boot DDL
  (`applyDataFixbacks`): apply it with `npm run db:migrate` (`start:with-migrate` does).
  If it has not run, owner-level destructive admin actions return 503 (they refuse to run
  unrecorded) and ordinary admin mutations still work but log a write error.
- `0034_cos_credit_validity` records the activation timestamp for future CoS credit terms,
  tracks 24-hour Starter/Pro grants, and stores the CoS-only daily subscription allowance.
  Purchases created before the recorded timestamp retain their original non-expiring terms.
  Apply it with `npm run db:migrate` before enabling the new checkouts.
- `drizzle-kit generate` currently cannot create new snapshots because the legacy
  `0027` and `0028` snapshot files share the same snapshot IDs as `0026`. Until that
  snapshot chain is repaired, new migrations must be authored and journaled manually;
  keep them additive and add their object coverage to `scripts/seed-migration-history.ts`.
- `0001`–`0023` and `0011_drop_sponsor_list.sql` remain historical record
  only — never journaled, never executed.

## CREATE INDEX CONCURRENTLY is not usable here

`npm run db:migrate` (`drizzle-kit migrate`) wraps every pending migration's
statements in one `session.transaction(...)` — confirmed against
`node_modules/drizzle-orm/pg-core/dialect.js`'s `migrate()`. PostgreSQL
rejects `CREATE INDEX CONCURRENTLY` inside a transaction block outright, so
any migration file using it will abort the entire pending batch, not just
itself. `0027_trgm_perf_indexes.sql` and `0028_notif_idempotency.sql` were
written non-concurrently for this reason — each takes a brief write lock on
its target table while building. If a future migration genuinely needs a
non-blocking concurrent index build on a hot table, it must be applied
outside `db:migrate` entirely (a one-off script against a fresh, non-pooled,
non-transactional connection), not added to this journal.
