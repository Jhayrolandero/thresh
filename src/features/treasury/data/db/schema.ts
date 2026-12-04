import { boolean, index, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { RULE_AUTHORS } from "@/features/rules/domain/rule";

import { SOLANA_NETWORKS } from "../../domain/solana-account";
import { WATCHABLE_KINDS } from "../../domain/watched-treasury";

export const networkEnum = pgEnum("network", SOLANA_NETWORKS);

export const treasuries = pgTable(
  "treasuries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    address: text("address").notNull(),
    network: networkEnum("network").notNull(),
    kind: text("kind", { enum: WATCHABLE_KINDS }).notNull(),
    multisigAddress: text("multisig_address"),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("treasuries_address_network_unique").on(t.address, t.network)],
);

/** A rule in the member's own words and the check it was compiled into (versioned JSON, see rules/domain/check.ts). */
export const rules = pgTable(
  "rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    check: jsonb("check").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    addedBy: text("added_by", { enum: RULE_AUTHORS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rules_treasury_id_idx").on(t.treasuryId)],
);
