import { eq, sql } from "drizzle-orm";

import { activityEvents, appUsers, treasuries } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import { MAX_DETAIL, type ActivityInput } from "../domain/activity";

/** Writes what people did. Single statements: the Neon HTTP driver has no transactions. */
export class ActivityRepository {
  constructor(private readonly db: TreasuryDb) {}

  /**
   * The events in one statement (a batch, such as a watch and its rules, is one write), then each wallet's
   * row in app_users: a login makes it (or counts one more login and moves last seen); any other action
   * only moves last seen of a wallet that has logged in.
   */
  async insert(input: ActivityInput | ActivityInput[], now: Date): Promise<void> {
    const events = Array.isArray(input) ? input : [input];
    if (events.length === 0) return;
    await this.db.insert(activityEvents).values(
      events.map((event) => ({
        wallet: event.wallet ?? null,
        telegramUserId: event.telegramUserId ?? null,
        action: event.action,
        treasuryId: treasuryRef(event.treasury),
        detail: event.detail ? event.detail.slice(0, MAX_DETAIL) : null,
        createdAt: now,
      })),
    );
    for (const [wallet, logins] of loginsByWallet(events)) {
      if (logins > 0) {
        await this.db
          .insert(appUsers)
          .values({ wallet, firstSeenAt: now, lastSeenAt: now })
          .onConflictDoUpdate({ target: appUsers.wallet, set: { lastSeenAt: now, loginCount: sql`${appUsers.loginCount} + 1` } });
      } else {
        await this.db.update(appUsers).set({ lastSeenAt: now }).where(eq(appUsers.wallet, wallet));
      }
    }
  }
}

/** Each wallet in the batch (usually one) with how many logins the batch holds. */
function loginsByWallet(events: ActivityInput[]): Map<string, number> {
  const wallets = new Map<string, number>();
  for (const { wallet, action } of events) {
    if (wallet) wallets.set(wallet, (wallets.get(wallet) ?? 0) + (action === "login" ? 1 : 0));
  }
  return wallets;
}

/** The treasury's id: given, or looked up by address and network inside the same statement (no second round trip). */
function treasuryRef(treasury: ActivityInput["treasury"]) {
  if (!treasury) return null;
  if ("id" in treasury) return treasury.id;
  return sql<string>`(select ${treasuries.id} from ${treasuries} where ${treasuries.address} = ${treasury.address} and ${treasuries.network} = ${treasury.network})`;
}
