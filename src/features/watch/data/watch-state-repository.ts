import { eq } from "drizzle-orm";

import { watchState } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { RuleStatuses } from "../domain/detect-rule-changes";
import type { WatchState } from "../domain/watch-state";

/** What the tick needs from storage; tests use an in-memory one. */
export type WatchStateStore = {
  get(treasuryId: string): Promise<WatchState | null>;
  /** A tick that went well: the new baseline, the time, and no error. */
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
      paymentCursor: row.lastPaymentCursor === null ? null : { time: row.lastPaymentTime, key: row.lastPaymentCursor },
      ruleStatuses: row.lastRuleStatuses as RuleStatuses,
      lastTickAt: row.lastTickAt,
      lastError: row.lastError,
    };
  }

  async save(state: Omit<WatchState, "lastError">): Promise<void> {
    const values = {
      lastPaymentCursor: state.paymentCursor?.key ?? null,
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
  return {
    rows,
    async get(id) {
      return rows.get(id) ?? null;
    },
    async save(state) {
      rows.set(state.treasuryId, { ...state, lastError: null });
    },
    async saveError(id, message) {
      const prior = rows.get(id);
      rows.set(id, prior ? { ...prior, lastError: message } : { treasuryId: id, paymentCursor: null, ruleStatuses: {}, lastTickAt: null, lastError: message });
    },
  };
}
