CREATE TABLE "telegram_answer_progress" (
	"chat_id" bigint NOT NULL,
	"message_id" bigint NOT NULL,
	"placeholder_id" bigint,
	"last_text" text NOT NULL,
	"last_edit_at" timestamp with time zone NOT NULL,
	"cleared" text,
	"delivered" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telegram_answer_progress_chat_id_message_id_pk" PRIMARY KEY("chat_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "telegram_chat_turns" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "telegram_chat_turns_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"chat_id" bigint NOT NULL,
	"role" text NOT NULL,
	"text" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "telegram_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "telegram_questions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"chat_id" bigint NOT NULL,
	"question_key" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"running_since" timestamp with time zone,
	"dispatched_at" timestamp with time zone,
	"handed_from" text,
	"owner" text,
	"job" jsonb,
	"finished_at" timestamp with time zone,
	"lost_at" timestamp with time zone,
	CONSTRAINT "telegram_questions_question_key_unique" UNIQUE("question_key")
);
--> statement-breakpoint
ALTER TABLE "telegram_actions" ADD COLUMN "request_key" text;--> statement-breakpoint
CREATE INDEX "telegram_answer_progress_created_at_idx" ON "telegram_answer_progress" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "telegram_chat_turns_chat_id_idx" ON "telegram_chat_turns" USING btree ("chat_id","id");--> statement-breakpoint
CREATE INDEX "telegram_chat_turns_at_idx" ON "telegram_chat_turns" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_questions_one_running_idx" ON "telegram_questions" USING btree ("chat_id") WHERE "telegram_questions"."running_since" is not null and "telegram_questions"."finished_at" is null;--> statement-breakpoint
CREATE INDEX "telegram_questions_chat_received_idx" ON "telegram_questions" USING btree ("chat_id","received_at");--> statement-breakpoint
CREATE INDEX "telegram_questions_chat_seq_idx" ON "telegram_questions" USING btree ("chat_id","seq");--> statement-breakpoint
ALTER TABLE "telegram_actions" ADD CONSTRAINT "telegram_actions_request_key_unique" UNIQUE("request_key");