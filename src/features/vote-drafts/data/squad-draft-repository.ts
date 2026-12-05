import { and, desc, eq, sql } from "drizzle-orm";

import { squadDrafts, treasuries } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

export type StoredDraft = typeof squadDrafts.$inferSelect;
/** A stored draft with the watched treasury it belongs to (the vote page reads both). */
export type DraftWithTreasury = { draft: StoredDraft; treasury: { id: string; address: string; network: (typeof treasuries.$inferSelect)["network"]; multisigAddress: string | null } };
/** A draft reserved before sending: the transaction index and proposal it will create. */
export type DraftReservation = Pick<StoredDraft, "treasuryId" | "ruleId" | "multisig" | "transactionIndex" | "proposalPda">;

/** What drafting needs from storage; the draft-check script uses an in-memory one. */
export type DraftStore = {
  /**
   * Reserves a draft as pending, before anything is sent. Null when the rule
   * already has a pending draft (one in flight per rule, enforced by a unique
   * partial index), so two requests can never both send.
   */
  reserve(draft: DraftReservation): Promise<StoredDraft | null>;
  /** The rule's pending draft, if one is in flight (or its outcome was never recorded). */
  pendingForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null>;
  /** The newest draft for the rule known to be on chain. */
  latestSubmittedForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null>;
  /** Records the signature as soon as the transaction is sent (still pending until confirmed). */
  markSent(id: string, signature: string): Promise<void>;
  /** The proposal is on chain. */
  markSubmitted(id: string): Promise<void>;
  /** It never landed: the rule is free again. */
  markFailed(id: string): Promise<void>;
};

const forRule = (treasuryId: string, ruleId: string) => and(eq(squadDrafts.treasuryId, treasuryId), eq(squadDrafts.ruleId, ruleId));

export class SquadDraftRepository implements DraftStore {
  constructor(private readonly db: TreasuryDb) {}

  async reserve(draft: DraftReservation): Promise<StoredDraft | null> {
    const [row] = await this.db
      .insert(squadDrafts)
      .values({ ...draft, status: "pending" })
      .onConflictDoNothing({ target: [squadDrafts.treasuryId, squadDrafts.ruleId], where: sql`${squadDrafts.status} = 'pending'` })
      .returning();
    return row ?? null;
  }

  async pendingForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null> {
    const [row] = await this.db.select().from(squadDrafts).where(and(forRule(treasuryId, ruleId), eq(squadDrafts.status, "pending"))).limit(1);
    return row ?? null;
  }

  async latestSubmittedForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null> {
    const [row] = await this.db
      .select()
      .from(squadDrafts)
      .where(and(forRule(treasuryId, ruleId), eq(squadDrafts.status, "submitted")))
      .orderBy(desc(squadDrafts.transactionIndex), desc(squadDrafts.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** One draft by id, with its treasury; null when there is none. */
  async getWithTreasury(id: string): Promise<DraftWithTreasury | null> {
    const [row] = await this.db
      .select({ draft: squadDrafts, treasury: { id: treasuries.id, address: treasuries.address, network: treasuries.network, multisigAddress: treasuries.multisigAddress } })
      .from(squadDrafts)
      .innerJoin(treasuries, eq(squadDrafts.treasuryId, treasuries.id))
      .where(eq(squadDrafts.id, id));
    return row ?? null;
  }

  /** A treasury's drafts in any status, newest first. */
  async listByTreasury(treasuryId: string): Promise<StoredDraft[]> {
    return this.db.select().from(squadDrafts).where(eq(squadDrafts.treasuryId, treasuryId)).orderBy(desc(squadDrafts.transactionIndex), desc(squadDrafts.createdAt));
  }

  async markSent(id: string, signature: string): Promise<void> {
    await this.db.update(squadDrafts).set({ signature }).where(eq(squadDrafts.id, id));
  }

  async markSubmitted(id: string): Promise<void> {
    await this.db.update(squadDrafts).set({ status: "submitted" }).where(eq(squadDrafts.id, id));
  }

  async markFailed(id: string): Promise<void> {
    await this.db.update(squadDrafts).set({ status: "failed" }).where(eq(squadDrafts.id, id));
  }
}

/** Storage that lives for one process (the draft-check script, tests), with the same one-pending-per-rule rule. */
export function memoryDraftStore(): DraftStore & { rows: StoredDraft[] } {
  const rows: StoredDraft[] = [];
  const same = (r: StoredDraft, treasuryId: string, ruleId: string) => r.treasuryId === treasuryId && r.ruleId === ruleId;
  const set = (id: string, change: Partial<StoredDraft>) => {
    const row = rows.find((r) => r.id === id);
    if (row) Object.assign(row, change);
  };
  return {
    rows,
    async reserve(draft) {
      if (draft.ruleId && rows.some((r) => same(r, draft.treasuryId, draft.ruleId as string) && r.status === "pending")) return null;
      const row: StoredDraft = { id: crypto.randomUUID(), createdAt: new Date(), signature: null, status: "pending", ...draft };
      rows.push(row);
      return { ...row };
    },
    async pendingForRule(treasuryId, ruleId) {
      const row = rows.find((r) => same(r, treasuryId, ruleId) && r.status === "pending");
      return row ? { ...row } : null;
    },
    async latestSubmittedForRule(treasuryId, ruleId) {
      const found = rows.filter((r) => same(r, treasuryId, ruleId) && r.status === "submitted").sort((a, b) => b.transactionIndex - a.transactionIndex)[0];
      return found ? { ...found } : null;
    },
    async markSent(id, signature) {
      set(id, { signature });
    },
    async markSubmitted(id) {
      set(id, { status: "submitted" });
    },
    async markFailed(id) {
      set(id, { status: "failed" });
    },
  };
}
