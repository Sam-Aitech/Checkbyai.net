-- Lets server/services/paidAlerts.ts claim each alert before sending it.
-- The unique index is partial, so rows written before this migration can never block it.
DO $$ BEGIN
ALTER TABLE "notification_log" ADD COLUMN "batch_id" varchar;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "notification_log" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "notification_log" ADD COLUMN "claimed_at" timestamp with time zone;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_notification_log_alert" ON "notification_log" USING btree ("user_id","change_id","channel") WHERE batch_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notification_log_batch_id" ON "notification_log" USING btree ("batch_id");
