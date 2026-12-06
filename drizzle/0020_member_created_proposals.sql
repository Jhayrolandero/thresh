ALTER TABLE "squad_drafts" ALTER COLUMN "transaction_index" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "squad_drafts" ALTER COLUMN "proposal_pda" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "squad_drafts" ADD COLUMN "suggestion" jsonb;--> statement-breakpoint
ALTER TABLE "squad_drafts" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "squad_drafts" ADD COLUMN "prepared" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "squad_drafts_one_suggestion_per_rule" ON "squad_drafts" USING btree ("treasury_id","rule_id") WHERE "squad_drafts"."status" = 'suggested';