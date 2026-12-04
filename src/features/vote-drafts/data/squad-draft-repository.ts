import { and, desc, eq } from "drizzle-orm";

import { squadDrafts } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

export type StoredDraft = typeof squadDrafts.$inferSelect;
export type NewDraft = Omit<typeof squadDrafts.$inferInsert, "id" | "createdAt">;

/** What drafting needs from storage; the script uses an in-memory one. */
export type DraftStore = {
  /** The newest draft made for a rule of a treasury, or null. */
  latestForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null>;
  add(draft: NewDraft): Promise<StoredDraft>;
};

export class SquadDraftRepository implements DraftStore {
  constructor(private readonly db: TreasuryDb) {}

  async latestForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null> {
    const [row] = await this.db
      .select()
      .from(squadDrafts)
      .where(and(eq(squadDrafts.treasuryId, treasuryId), eq(squadDrafts.ruleId, ruleId)))
      .orderBy(desc(squadDrafts.createdAt), desc(squadDrafts.transactionIndex))
      .limit(1);
    return row ?? null;
  }

  /** A treasury's drafts, newest first. */
  async listByTreasury(treasuryId: string): Promise<StoredDraft[]> {
    return this.db.select().from(squadDrafts).where(eq(squadDrafts.treasuryId, treasuryId)).orderBy(desc(squadDrafts.createdAt));
  }

  async add(draft: NewDraft): Promise<StoredDraft> {
    const [row] = await this.db.insert(squadDrafts).values(draft).returning();
    return row;
  }
}

/** Storage that lives for one process (the draft-check script). */
export function memoryDraftStore(): DraftStore {
  const rows: StoredDraft[] = [];
  return {
    async latestForRule(treasuryId, ruleId) {
      return rows.filter((r) => r.treasuryId === treasuryId && r.ruleId === ruleId).at(-1) ?? null;
    },
    async add(draft) {
      const row: StoredDraft = { id: crypto.randomUUID(), createdAt: new Date(), ruleId: draft.ruleId ?? null, ...draft } as StoredDraft;
      rows.push(row);
      return row;
    },
  };
}
