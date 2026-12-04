-- Idempotent by hand, like 0003 and 0004: safe to run on a database that already has these tables.
CREATE TABLE IF NOT EXISTS "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"treasury_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"facts" jsonb NOT NULL,
	"source" text NOT NULL,
	"squad_draft_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"telegram_message_id" bigint,
	"telegram_status" text DEFAULT 'pending' NOT NULL,
	CONSTRAINT "alerts_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watch_state" (
	"treasury_id" uuid PRIMARY KEY NOT NULL,
	"last_payment_cursor" text,
	"last_payment_time" timestamp with time zone,
	"last_rule_statuses" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_tick_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alerts_treasury_id_treasuries_id_fk') THEN
		ALTER TABLE "alerts" ADD CONSTRAINT "alerts_treasury_id_treasuries_id_fk" FOREIGN KEY ("treasury_id") REFERENCES "public"."treasuries"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alerts_squad_draft_id_squad_drafts_id_fk') THEN
		ALTER TABLE "alerts" ADD CONSTRAINT "alerts_squad_draft_id_squad_drafts_id_fk" FOREIGN KEY ("squad_draft_id") REFERENCES "public"."squad_drafts"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_state_treasury_id_treasuries_id_fk') THEN
		ALTER TABLE "watch_state" ADD CONSTRAINT "watch_state_treasury_id_treasuries_id_fk" FOREIGN KEY ("treasury_id") REFERENCES "public"."treasuries"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "alerts_treasury_created_idx" ON "alerts" USING btree ("treasury_id","created_at");
