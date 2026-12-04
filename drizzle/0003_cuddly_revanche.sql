-- Idempotent by hand (2026-12-04): squad_drafts was first applied to the shared dev DB as a 0002 that was
-- then renumbered behind Telegram's 0002, so the table may already exist.
CREATE TABLE IF NOT EXISTS "squad_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid,
	"treasury_id" uuid NOT NULL,
	"multisig" text NOT NULL,
	"transaction_index" bigint NOT NULL,
	"proposal_pda" text NOT NULL,
	"signature" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'squad_drafts_rule_id_rules_id_fk') THEN
		ALTER TABLE "squad_drafts" ADD CONSTRAINT "squad_drafts_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'squad_drafts_treasury_id_treasuries_id_fk') THEN
		ALTER TABLE "squad_drafts" ADD CONSTRAINT "squad_drafts_treasury_id_treasuries_id_fk" FOREIGN KEY ("treasury_id") REFERENCES "public"."treasuries"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "squad_drafts_treasury_rule_idx" ON "squad_drafts" USING btree ("treasury_id","rule_id");
