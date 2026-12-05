CREATE TABLE IF NOT EXISTS "telegram_choices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" bigint NOT NULL,
	"asked_by" bigint,
	"message_id" bigint NOT NULL,
	"text" text NOT NULL,
	"reply_to_text" text,
	"reply_to_message_id" bigint,
	"treasury_ids" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN IF NOT EXISTS "telegram_chat_id" bigint;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "alerts_telegram_post_idx" ON "alerts" USING btree ("telegram_chat_id","telegram_message_id");
