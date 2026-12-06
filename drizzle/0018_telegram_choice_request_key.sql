ALTER TABLE "telegram_choices" ADD COLUMN "request_key" text;--> statement-breakpoint
ALTER TABLE "telegram_choices" ADD COLUMN "picker_message_id" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_choices_request_key_idx" ON "telegram_choices" USING btree ("request_key") WHERE "telegram_choices"."request_key" is not null;