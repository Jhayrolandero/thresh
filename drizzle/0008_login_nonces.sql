CREATE TABLE IF NOT EXISTS "login_nonces" (
	"nonce" text PRIMARY KEY NOT NULL,
	"domain" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "login_nonces_expires_at_idx" ON "login_nonces" USING btree ("expires_at");