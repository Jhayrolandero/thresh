import { and, desc, eq, sql } from "drizzle-orm";

import type { Owner } from "@/features/auth/domain/owner";

import type { WatchedTreasury } from "../../domain/watched-treasury";
import { treasuries, treasuryWatchers } from "./schema";
import type { TreasuryDb } from "./treasury-repository";

/**
 * Who watches which treasury (see treasuryWatchers). The treasury row is shared; these rows only decide whose sidebar
 * lists it. Every statement is a single one: the Neon HTTP driver has no interactive transactions.
 */
export class WatcherRepository {
  constructor(private readonly db: TreasuryDb) {}

  /** The owner watches the treasury. Watching again changes nothing (one row per treasury and owner). */
  async add(treasuryId: string, owner: Owner): Promise<void> {
    await this.db.insert(treasuryWatchers).values({ treasuryId, ownerKind: owner.kind, ownerId: owner.id }).onConflictDoNothing();
  }

  /** The treasuries this owner watches, the one they watched last first. */
  async listTreasuries(owner: Owner): Promise<WatchedTreasury[]> {
    const rows = await this.db
      .select({ treasury: treasuries })
      .from(treasuryWatchers)
      .innerJoin(treasuries, eq(treasuryWatchers.treasuryId, treasuries.id))
      .where(and(eq(treasuryWatchers.ownerKind, owner.kind), eq(treasuryWatchers.ownerId, owner.id)))
      .orderBy(desc(treasuryWatchers.createdAt), desc(treasuryWatchers.id));
    return rows.map((row) => row.treasury);
  }

  /**
   * Login: the guest's watched treasuries become the wallet's. One statement (it deletes the guest's rows and inserts
   * them for the wallet, skipping a treasury the wallet already watches), so it either moves them all or none.
   */
  async adoptGuest(guestId: string, wallet: string): Promise<void> {
    await this.db.execute(sql`
      with moved as (
        delete from ${treasuryWatchers} where ${treasuryWatchers.ownerKind} = 'guest' and ${treasuryWatchers.ownerId} = ${guestId}::text
        returning ${treasuryWatchers.treasuryId} as treasury_id, ${treasuryWatchers.createdAt} as created_at
      )
      insert into ${treasuryWatchers} (treasury_id, owner_kind, owner_id, created_at)
      select treasury_id, 'wallet', ${wallet}::text, created_at from moved
      on conflict do nothing
    `);
  }
}
