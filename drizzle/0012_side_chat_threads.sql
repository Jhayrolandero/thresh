ALTER TABLE "chat_threads" DROP CONSTRAINT IF EXISTS "chat_threads_wallet_treasury_unique";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_threads_wallet_treasury_idx" ON "chat_threads" USING btree ("wallet","address","network","updated_at");
