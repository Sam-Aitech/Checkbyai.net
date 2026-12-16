-- Additive only: preserve all balances, checkout replay guards and review data.
CREATE TABLE IF NOT EXISTS billing_payments (
  session_id varchar PRIMARY KEY,
  user_id varchar,
  package_type varchar,
  amount_total integer,
  currency varchar NOT NULL DEFAULT 'gbp',
  payment_status varchar NOT NULL,
  fulfillment_status varchar NOT NULL DEFAULT 'pending',
  notification_status varchar NOT NULL DEFAULT 'pending',
  customer_email_sent boolean NOT NULL DEFAULT false,
  admin_email_sent boolean NOT NULL DEFAULT false,
  notification_locked_until timestamptz,
  purchased_at timestamptz NOT NULL,
  fulfilled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_payments_user_idx ON billing_payments(user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app_schema_migrations (
  key varchar PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
