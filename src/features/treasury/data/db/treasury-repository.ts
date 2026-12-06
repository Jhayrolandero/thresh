import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { SolanaNetwork } from "../../domain/solana-account";
import type { WatchedTreasury, WatchInput } from "../../domain/watched-treasury";
import * as schema from "./schema";
import { treasuries } from "./schema";

/** Any Drizzle Postgres client built with our schema: Neon in the app, PGlite in tests. */
export type TreasuryDb = PgDatabase<PgQueryResultHKT, typeof schema>;

const sameTreasury = (address: string, network: SolanaNetwork) =>
  and(eq(treasuries.address, address), eq(treasuries.network, network));

export class TreasuryRepository {
  constructor(private readonly db: TreasuryDb) {}

  /**
   * Watch a treasury, or refresh it when (address, network) is already watched.
   * A second watch keeps the stored label when the new input has none, and the stored multisig when
   * the input leaves it out (undefined); a null multisig clears it (a link that no longer holds).
   */
  async watch(input: WatchInput): Promise<WatchedTreasury> {
    const [row] = await this.db
      .insert(treasuries)
      .values({
        address: input.address,
        network: input.network,
        kind: input.kind,
        multisigAddress: input.multisigAddress ?? null,
        label: input.label ?? null,
      })
      .onConflictDoUpdate({
        target: [treasuries.address, treasuries.network],
        set: {
          kind: input.kind,
          multisigAddress: input.multisigAddress === undefined ? sql`${treasuries.multisigAddress}` : input.multisigAddress,
          label: sql`coalesce(excluded.label, ${treasuries.label})`,
        },
      })
      .returning();
    return row;
  }

  /** Every watched treasury, newest first. */
  async list(): Promise<WatchedTreasury[]> {
    return this.db.select().from(treasuries).orderBy(desc(treasuries.createdAt));
  }

  /** The rows watched at these addresses on one network (none for an address nobody watches). */
  async listByAddresses(addresses: readonly string[], network: SolanaNetwork): Promise<WatchedTreasury[]> {
    if (addresses.length === 0) return [];
    return this.db
      .select()
      .from(treasuries)
      .where(and(inArray(treasuries.address, [...addresses]), eq(treasuries.network, network)));
  }

  /** The address on every network it is watched on (mainnet and devnet are separate treasuries). */
  async listByAddress(address: string): Promise<WatchedTreasury[]> {
    return this.db.select().from(treasuries).where(eq(treasuries.address, address));
  }

  /** The treasuries watched at an address: as the watched address itself, or as the Squads multisig that owns the vault. */
  async listWatchedAt(address: string): Promise<WatchedTreasury[]> {
    return this.db
      .select()
      .from(treasuries)
      .where(or(eq(treasuries.address, address), eq(treasuries.multisigAddress, address)));
  }

  async getById(id: string): Promise<WatchedTreasury | null> {
    const [row] = await this.db.select().from(treasuries).where(eq(treasuries.id, id));
    return row ?? null;
  }

  async get(address: string, network: SolanaNetwork): Promise<WatchedTreasury | null> {
    const [row] = await this.db.select().from(treasuries).where(sameTreasury(address, network));
    return row ?? null;
  }

  /** Names a watched treasury. Returns the row, or null when it is not watched. */
  async setLabel(address: string, network: SolanaNetwork, label: string): Promise<WatchedTreasury | null> {
    const [row] = await this.db.update(treasuries).set({ label }).where(sameTreasury(address, network)).returning();
    return row ?? null;
  }

  /**
   * Saves a verified Squad link on a row stored as a plain wallet: it becomes that Squad's vault.
   * Update only: it never creates a row and never changes a label or a row of another kind.
   * Returns whether a row was updated.
   */
  async linkVault(address: string, network: SolanaNetwork, multisigAddress: string): Promise<boolean> {
    const updated = await this.db
      .update(treasuries)
      .set({ kind: "squads_vault", multisigAddress })
      .where(and(sameTreasury(address, network), eq(treasuries.kind, "wallet")))
      .returning({ id: treasuries.id });
    return updated.length > 0;
  }

  /** Stop watching. Returns whether a row was removed. */
  async remove(address: string, network: SolanaNetwork): Promise<boolean> {
    const removed = await this.db
      .delete(treasuries)
      .where(sameTreasury(address, network))
      .returning({ id: treasuries.id });
    return removed.length > 0;
  }
}
