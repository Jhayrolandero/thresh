ALTER TABLE "telegram_choices" ADD COLUMN "kind" text DEFAULT 'treasury' NOT NULL;--> statement-breakpoint
ALTER TABLE "telegram_choices" ADD COLUMN "rule_choice" jsonb;