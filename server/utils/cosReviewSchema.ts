export const COS_REVIEW_SCHEMA_SQL = [
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='users' AND column_name='single_credits') THEN
      ALTER TABLE users ADD COLUMN single_credits integer DEFAULT 0;
    END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS app_schema_migrations (
    key varchar PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
  )`,
  // A separate marker handles columns pre-created by deployment schema sync.
  // A column-exists check alone would skip the required one-time backfill.
  `DO $$ BEGIN
    INSERT INTO app_schema_migrations(key) VALUES('cos-single-credit-subset')
      ON CONFLICT (key) DO NOTHING;
    IF FOUND AND to_regclass('public.billing_payments') IS NOT NULL THEN
      UPDATE users u SET single_credits = GREATEST(0, LEAST(COALESCE(u.credits,0), p.total::integer))
      FROM (SELECT user_id, COUNT(*) AS total FROM billing_payments
        WHERE package_type='cos_check_single' AND payment_status='paid'
          AND fulfillment_status='fulfilled' GROUP BY user_id) p
      WHERE u.id=p.user_id;
    END IF;
  END $$`,
  `ALTER TABLE verification_results ADD COLUMN IF NOT EXISTS review_state varchar`,
  `ALTER TABLE verification_results ADD COLUMN IF NOT EXISTS pending_reason varchar`,
  `ALTER TABLE verification_results ADD COLUMN IF NOT EXISTS disclosure_tier varchar`,
  `ALTER TABLE verification_results ADD COLUMN IF NOT EXISTS viewed_at timestamp`,
  `ALTER TABLE verification_results ADD COLUMN IF NOT EXISTS needs_more_info boolean DEFAULT false`,
  `CREATE INDEX IF NOT EXISTS idx_verification_review_state ON verification_results(review_state)`,
  `ALTER TABLE paid_submissions ADD COLUMN IF NOT EXISTS user_id varchar`,
];

// Invoked under the existing single-leader boot lock, before ORM user queries.
export async function ensureCosReviewSchema(client: { query(sql: string): Promise<unknown> }) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '15s'");
    for (const statement of COS_REVIEW_SCHEMA_SQL) await client.query(statement);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
