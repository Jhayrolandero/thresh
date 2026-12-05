import { eq, sql } from "drizzle-orm";

import { activityEvents, appUsers, treasuries } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import { MAX_DETAIL, type ActivityInput } from "../domain/activity";

/** Writes what people did. Single statements: the Neon HTTP driver has no transactions. */
export class ActivityRepository {
  constructor(private readonly db: TreasuryDb) {}

  /**
   * One event, then the wallet's row in app_users: a login makes it (or counts one more login and moves
   * last seen); any other action only moves last seen of a wallet that has logged in.
   */
  async insert(input: ActivityInput, now: Date): Promise<void> {
    await this.db.insert(activityEvents).values({
      wallet: input.wallet ?? null,
      telegramUserId: input.telegramUserId ?? null,
      action: input.action,
      treasuryId: treasuryRef(input.treasury),
      detail: input.detail ? input.detail.slice(0, MAX_DETAIL) : null,
      createdAt: now,
    });
    if (!input.wallet) return;
    if (input.action === "login") {
      await this.db
        .insert(appUsers)
        .values({ wallet: input.wallet, firstSeenAt: now, lastSeenAt: now })
        .onConflictDoUpdate({ target: appUsers.wallet, set: { lastSeenAt: now, loginCount: sql`${appUsers.loginCount} + 1` } });
    } else {
      await this.db.update(appUsers).set({ lastSeenAt: now }).where(eq(appUsers.wallet, input.wallet));
    }
  }
}

/** The treasury's id: given, or looked up by address and network inside the same statement (no second round trip). */
function treasuryRef(treasury: ActivityInput["treasury"]) {
  if (!treasury) return null;
  if ("id" in treasury) return treasury.id;
  return sql<string>`(select ${treasuries.id} from ${treasuries} where ${treasuries.address} = ${treasury.address} and ${treasuries.network} = ${treasury.network})`;
}
