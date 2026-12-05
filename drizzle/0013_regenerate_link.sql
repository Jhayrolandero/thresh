ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "replaces_question_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_replaces_question_id_chat_messages_id_fk" FOREIGN KEY ("replaces_question_id") REFERENCES "public"."chat_messages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
