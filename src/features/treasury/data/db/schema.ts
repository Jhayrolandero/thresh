import { pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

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
