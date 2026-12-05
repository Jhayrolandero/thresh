CREATE TABLE "ai_model_settings" (
	"role" text PRIMARY KEY NOT NULL,
	"provider" text,
	"model" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone
);
