-- Idempotent by hand, like 0003 to 0005: safe to run on a database that already has these columns.
ALTER TABLE "watch_state" ADD COLUMN IF NOT EXISTS "lease_owner" text;--> statement-breakpoint
ALTER TABLE "watch_state" ADD COLUMN IF NOT EXISTS "lease_until" timestamp with time zone;
