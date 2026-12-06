CREATE TABLE "treasury_watchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"treasury_id" uuid NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "treasury_watchers_owner_unique" UNIQUE("treasury_id","owner_kind","owner_id")
);
--> statement-breakpoint
ALTER TABLE "chat_threads" ALTER COLUMN "wallet" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_threads" ADD COLUMN "guest_id" text;--> statement-breakpoint
ALTER TABLE "treasury_watchers" ADD CONSTRAINT "treasury_watchers_treasury_id_treasuries_id_fk" FOREIGN KEY ("treasury_id") REFERENCES "public"."treasuries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "treasury_watchers_owner_idx" ON "treasury_watchers" USING btree ("owner_kind","owner_id");--> statement-breakpoint
CREATE INDEX "chat_threads_guest_treasury_idx" ON "chat_threads" USING btree ("guest_id","address","network","updated_at");--> statement-breakpoint
ALTER TABLE "chat_threads" ADD CONSTRAINT "chat_threads_one_owner" CHECK (("chat_threads"."wallet" is not null) <> ("chat_threads"."guest_id" is not null));