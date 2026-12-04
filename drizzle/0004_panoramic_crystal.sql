-- Idempotent by hand, like 0003: safe to run on a database that already has these changes.
ALTER TABLE "squad_drafts" ALTER COLUMN "signature" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "squad_drafts" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'submitted' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "squad_drafts_one_pending_per_rule" ON "squad_drafts" USING btree ("treasury_id","rule_id") WHERE "squad_drafts"."status" = 'pending';
