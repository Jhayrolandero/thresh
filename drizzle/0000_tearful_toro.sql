CREATE TYPE "public"."network" AS ENUM('mainnet', 'devnet');--> statement-breakpoint
CREATE TABLE "treasuries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"network" "network" NOT NULL,
	"kind" text NOT NULL,
	"multisig_address" text,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "treasuries_address_network_unique" UNIQUE("address","network")
);
