DO $$ BEGIN
ALTER TABLE "verification_results" ADD COLUMN "customer_note" text;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;
