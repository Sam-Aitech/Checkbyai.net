DO $$ BEGIN
ALTER TABLE "users" ADD COLUMN "single_credits" integer DEFAULT 0;
IF to_regclass('public.billing_payments') IS NOT NULL THEN
  UPDATE users u SET single_credits = GREATEST(0, LEAST(COALESCE(u.credits,0), p.total::integer))
  FROM (SELECT user_id, COUNT(*) AS total FROM billing_payments
    WHERE package_type='cos_check_single' AND payment_status='paid'
      AND fulfillment_status='fulfilled' GROUP BY user_id) p
  WHERE u.id=p.user_id;
END IF;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "verification_results" ADD COLUMN "review_state" varchar;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "verification_results" ADD COLUMN "pending_reason" varchar;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "verification_results" ADD COLUMN "disclosure_tier" varchar;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "verification_results" ADD COLUMN "viewed_at" timestamp;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "verification_results" ADD COLUMN "needs_more_info" boolean DEFAULT false;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_verification_review_state" ON "verification_results" USING btree ("review_state");
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "paid_submissions" ADD COLUMN "user_id" varchar;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;
