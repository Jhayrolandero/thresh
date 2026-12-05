import { and, eq, isNull, lt, or } from "drizzle-orm";

import { watchState } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { RuleStatuses } from "../domain/detect-rule-changes";
import type { WatchState } from "../domain/watch-state";

/** The payment keys at the cursor's time, stored as one text (keys have no spaces); "none" marks a baseline taken with nothing to record. */
const NO_KEYS = "none";
export const formatCursorKeys = (keys: string[]): string => (keys.length === 0 ? NO_KEYS : keys.join(" "));
export const parseCursorKeys = (text: string): string[] => (text === NO_KEYS ? [] : text.split(" "));

/** What the tick needs from storage; tests use an in-memory one. */
export type WatchStateStore = {
  get(treasuryId: string): Promise<WatchState | null>;
  /**
   * Takes the treasury's lease for `ttlMs` from `now`, in one atomic statement: true when no one holds it
   * (or the holder's lease ran out), false when another tick is working on the treasury. A tick that dies
   * leaves a lease that simply runs out.
   */
  claim(treasuryId: string, owner: string, now: Date, ttlMs: number): Promise<boolean>;
  /** Gives the lease back, if `owner` still holds it. */
  release(treasuryId: string, owner: string): Promise<void>;  /** A tick that went well: the new baseline, the time, and no error. */
  save(state: Omit<WatchState, "lastError">): Promise<void>;
  /** A tick that failed: only the error is kept (the baseline stays as it was). */
  saveError(treasuryId: string, message: string): Promise<void>;
};

export class WatchStateRepository implements WatchStateStore {
  constructor(private readonly db: TreasuryDb) {}

  async get(treasuryId: string): Promise<WatchState | null> {
    const [row] = await this.db.select().from(watchState).where(eq(watchState.treasuryId, treasuryId));
    if (!row) return null;
    return {
      treasuryId: row.treasuryId,
      paymentCursor: row.lastPaymentCursor === null ? null : { time: row.lastPaymentTime, keys: parseCursorKeys(row.lastPaymentCursor) },
      ruleStatuses: row.lastRuleStatuses as RuleStatuses,
      lastTickAt: row.lastTickAt,
      lastError: row.lastError,
    };
  }

  async claim(treasuryId: string, owner: string, now: Date, ttlMs: number): Promise<boolean> {
    const lease = { leaseOwner: owner, leaseUntil: new Date(now.getTime() + ttlMs) };
    const taken = await this.db
      .insert(watchState)
      .values({ treasuryId, ...lease })
      .onConflictDoUpdate({ target: watchState.treasuryId, set: lease, setWhere: or(isNull(watchState.leaseUntil), lt(watchState.leaseUntil, now)) })
      .returning({ id: watchState.treasuryId });
    return taken.length > 0;
  }

  async release(treasuryId: string, owner: string): Promise<void> {
    await this.db.update(watchState).set({ leaseUntil: null, leaseOwner: null }).where(and(eq(watchState.treasuryId, treasuryId), eq(watchState.leaseOwner, owner)));
  }

  /** Clears a lease whose time has run out (a tick that died); false when there is none, or a live tick still holds it. The tick itself never calls this: only the operator page. */
  async clearStaleLease(treasuryId: string, now: Date): Promise<boolean> {
    // One conditional statement: a tick that takes the lease between a look and this write is never undone.
    const cleared = await this.db
      .update(watchState)
      .set({ leaseUntil: null, leaseOwner: null })
      .where(and(eq(watchState.treasuryId, treasuryId), lt(watchState.leaseUntil, now)))
      .returning({ id: watchState.treasuryId });
    return cleared.length > 0;
  }

  async save(state: Omit<WatchState, "lastError">): Promise<void> {
    const values = {
      lastPaymentCursor: state.paymentCursor ? formatCursorKeys(state.paymentCursor.keys) : null,
      lastPaymentTime: state.paymentCursor?.time ?? null,
      lastRuleStatuses: state.ruleStatuses,
      lastTickAt: state.lastTickAt,
      lastError: null,
    };
    await this.db
      .insert(watchState)
      .values({ treasuryId: state.treasuryId, ...values })
      .onConflictDoUpdate({ target: watchState.treasuryId, set: values });
  }

  async saveError(treasuryId: string, message: string): Promise<void> {
    await this.db
      .insert(watchState)
      .values({ treasuryId, lastError: message })
      .onConflictDoUpdate({ target: watchState.treasuryId, set: { lastError: message } });
  }
}

/** Storage that lives for one process (tests, dry runs). */
export function memoryWatchStateStore(): WatchStateStore & { rows: Map<string, WatchState> } {
  const rows = new Map<string, WatchState>();
  const leases = new Map<string, { owner: string; until: number }>();
  return {
    rows,
    async get(id) {
      return rows.get(id) ?? null;
    },
    async claim(id, owner, now, ttlMs) {
      const held = leases.get(id);
      if (held && held.until >= now.getTime()) return false;
      leases.set(id, { owner, until: now.getTime() + ttlMs });
      return true;
    },
    async release(id, owner) {
      if (leases.get(id)?.owner === owner) leases.delete(id);
    },    async save(state) {
      rows.set(state.treasuryId, { ...state, lastError: null });
    },
    async saveError(id, message) {
      const prior = rows.get(id);
      rows.set(id, prior ? { ...prior, lastError: message } : { treasuryId: id, paymentCursor: null, ruleStatuses: {}, lastTickAt: null, lastError: message });
    },
  };
}
