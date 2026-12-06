import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { squadDrafts, treasuries } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { PreparedCreate, SuggestionDetails } from "../domain/vote-suggestion";

type DraftRow = typeof squadDrafts.$inferSelect;
/** A draft with a proposal address (Thresh's, or a suggestion a member created): pending, submitted or failed. */
export type StoredDraft = Omit<DraftRow, "transactionIndex" | "proposalPda"> & { transactionIndex: number; proposalPda: string };
/** A suggestion no member has created yet (status suggested), or one closed before anyone did. */
export type StoredSuggestion = DraftRow & { ruleId: string; suggestion: SuggestionDetails };
type TreasuryOfDraft = { id: string; address: string; network: (typeof treasuries.$inferSelect)["network"]; multisigAddress: string | null };
/** A stored draft with the watched treasury it belongs to (the vote page reads both). */
export type DraftWithTreasury = { draft: StoredDraft; treasury: TreasuryOfDraft };
/** A suggestion with the watched treasury it belongs to (its page and the create flow read both). */
export type SuggestionWithTreasury = { suggestion: StoredSuggestion; treasury: TreasuryOfDraft };
/** A draft reserved before sending: the transaction index and proposal it will create. */
export type DraftReservation = Pick<StoredDraft, "treasuryId" | "ruleId" | "multisig" | "transactionIndex" | "proposalPda">;
/** A new suggestion for a rule (nothing on chain). */
export type SuggestionInput = { treasuryId: string; ruleId: string; multisig: string; suggestion: SuggestionDetails };
/**
 * What a member's create will make: the proposal at this index, created by that wallet, by the exact transaction it
 * signed (its signature, saved before it is sent, so an outcome lost in transit can still be settled by it).
 */
export type CreateClaim = { transactionIndex: number; proposalPda: string; createdBy: string; signature: string };

/** Rows that carry a proposal address. Only drafts (never suggestions not yet created) have one. */
const asDraft = (row: DraftRow): StoredDraft => {
  if (row.transactionIndex === null || row.proposalPda === null) throw new Error("squad draft row without a transaction index");
  return { ...row, transactionIndex: row.transactionIndex, proposalPda: row.proposalPda };
};
const asSuggestion = (row: DraftRow): StoredSuggestion => {
  if (row.ruleId === null || row.suggestion === null) throw new Error("squad draft row is not a suggestion");
  return { ...row, ruleId: row.ruleId, suggestion: row.suggestion };
};
/** Leaves a suggestion's row as it was before a member tried to create it. */
const UNCLAIMED = { status: "suggested" as const, transactionIndex: null, proposalPda: null, signature: null, createdBy: null, prepared: null };

/**
 * Settles one attempt at a member's create, named by its signature: a single conditional write that applies only while
 * the row is still pending with that signature. "superseded" (not an error) when it isn't: the attempt was already
 * settled, or the row was reset and claimed again by a later attempt, whose signature must survive a late settle of
 * this one.
 */
export type SettleCreate = (id: string, signature: string) => Promise<"applied" | "superseded">;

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
  /** A member's create that never landed: the row is the rule's open suggestion again (see SettleCreate). */
  backToSuggested: SettleCreate;
  /** A member's create is on chain: a submitted draft created by that member (see SettleCreate). */
  markCreateSubmitted: SettleCreate;
  /** The rule's open suggestion (nothing on chain yet), if any. */
  openSuggestionForRule(treasuryId: string, ruleId: string): Promise<StoredSuggestion | null>;
  /** Saves a suggestion; null when the rule already has an open one (one per rule, enforced by a unique partial index). */
  suggest(input: SuggestionInput): Promise<StoredSuggestion | null>;
};

/** What creating a suggested proposal needs from storage. */
export type SuggestionStore = {
  getSuggestion(id: string): Promise<SuggestionWithTreasury | null>;
  /** Saves (or clears) the create transaction built for a member. */
  savePrepared(id: string, prepared: PreparedCreate | null): Promise<void>;
  /**
   * suggested -> pending with the proposal it will create and the signed transaction's signature, before it is sent,
   * only while still suggested (the prepared build stays: its expiry times the pending row); null when it isn't (any more).
   */
  claimForCreate(id: string, claim: CreateClaim): Promise<StoredDraft | null>;
  markCreateSubmitted: SettleCreate;
  backToSuggested: SettleCreate;
};

const forRule = (treasuryId: string, ruleId: string) => and(eq(squadDrafts.treasuryId, treasuryId), eq(squadDrafts.ruleId, ruleId));

export class SquadDraftRepository implements DraftStore, SuggestionStore {
  constructor(private readonly db: TreasuryDb) {}

  async reserve(draft: DraftReservation): Promise<StoredDraft | null> {
    const [row] = await this.db
      .insert(squadDrafts)
      .values({ ...draft, status: "pending" })
      .onConflictDoNothing({ target: [squadDrafts.treasuryId, squadDrafts.ruleId], where: sql`${squadDrafts.status} = 'pending'` })
      .returning();
    return row ? asDraft(row) : null;
  }

  async pendingForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null> {
    const [row] = await this.db.select().from(squadDrafts).where(and(forRule(treasuryId, ruleId), eq(squadDrafts.status, "pending"))).limit(1);
    return row ? asDraft(row) : null;
  }

  async latestSubmittedForRule(treasuryId: string, ruleId: string): Promise<StoredDraft | null> {
    const [row] = await this.db
      .select()
      .from(squadDrafts)
      .where(and(forRule(treasuryId, ruleId), eq(squadDrafts.status, "submitted")))
      .orderBy(desc(squadDrafts.transactionIndex), desc(squadDrafts.createdAt))
      .limit(1);
    return row ? asDraft(row) : null;
  }

  private async withTreasury(id: string) {
    const [row] = await this.db
      .select({ draft: squadDrafts, treasury: { id: treasuries.id, address: treasuries.address, network: treasuries.network, multisigAddress: treasuries.multisigAddress } })
      .from(squadDrafts)
      .innerJoin(treasuries, eq(squadDrafts.treasuryId, treasuries.id))
      .where(eq(squadDrafts.id, id));
    return row ?? null;
  }

  /** One draft by id, with its treasury; null when there is none (a suggestion no member has created is not a draft). */
  async getWithTreasury(id: string): Promise<DraftWithTreasury | null> {
    const row = await this.withTreasury(id);
    return row && row.draft.transactionIndex !== null ? { draft: asDraft(row.draft), treasury: row.treasury } : null;
  }

  /** One suggestion by id (open or closed), with its treasury; null when there is none or it was created since. */
  async getSuggestion(id: string): Promise<SuggestionWithTreasury | null> {
    const row = await this.withTreasury(id);
    // A suggestion whose rule was deleted (rule_id set null) is no longer one.
    if (!row || (row.draft.status !== "suggested" && row.draft.status !== "closed") || row.draft.ruleId === null || row.draft.suggestion === null) return null;
    return { suggestion: asSuggestion(row.draft), treasury: row.treasury };
  }

  /** A treasury's drafts with a proposal (pending, submitted or failed), newest first; suggestions not created are left out. */
  async listByTreasury(treasuryId: string): Promise<StoredDraft[]> {
    const rows = await this.db
      .select()
      .from(squadDrafts)
      .where(and(eq(squadDrafts.treasuryId, treasuryId), isNotNull(squadDrafts.transactionIndex)))
      .orderBy(desc(squadDrafts.transactionIndex), desc(squadDrafts.createdAt));
    return rows.map(asDraft);
  }

  /** A treasury's open suggestions, newest first (one whose rule was deleted is left out). */
  async openSuggestions(treasuryId: string): Promise<StoredSuggestion[]> {
    const rows = await this.db
      .select()
      .from(squadDrafts)
      .where(and(eq(squadDrafts.treasuryId, treasuryId), eq(squadDrafts.status, "suggested"), isNotNull(squadDrafts.ruleId)))
      .orderBy(desc(squadDrafts.createdAt));
    return rows.map(asSuggestion);
  }

  async openSuggestionForRule(treasuryId: string, ruleId: string): Promise<StoredSuggestion | null> {
    const [row] = await this.db.select().from(squadDrafts).where(and(forRule(treasuryId, ruleId), eq(squadDrafts.status, "suggested"))).limit(1);
    return row ? asSuggestion(row) : null;
  }

  async suggest(input: SuggestionInput): Promise<StoredSuggestion | null> {
    const [row] = await this.db
      .insert(squadDrafts)
      .values({ ...input, status: "suggested" })
      .onConflictDoNothing({ target: [squadDrafts.treasuryId, squadDrafts.ruleId], where: sql`${squadDrafts.status} = 'suggested'` })
      .returning();
    return row ? asSuggestion(row) : null;
  }

  /** Closes these rules' open suggestions (their rules read not broken any more); returns how many. */
  async closeSuggestions(treasuryId: string, ruleIds: readonly string[]): Promise<number> {
    if (ruleIds.length === 0) return 0;
    const rows = await this.db
      .update(squadDrafts)
      .set({ status: "closed", prepared: null })
      .where(and(eq(squadDrafts.treasuryId, treasuryId), inArray(squadDrafts.ruleId, [...ruleIds]), eq(squadDrafts.status, "suggested")))
      .returning({ id: squadDrafts.id });
    return rows.length;
  }

  async savePrepared(id: string, prepared: PreparedCreate | null): Promise<void> {
    await this.db.update(squadDrafts).set({ prepared }).where(and(eq(squadDrafts.id, id), eq(squadDrafts.status, "suggested")));
  }

  async claimForCreate(id: string, claim: CreateClaim): Promise<StoredDraft | null> {
    try {
      const [row] = await this.db
        .update(squadDrafts)
        .set({ ...claim, status: "pending" })
        .where(and(eq(squadDrafts.id, id), eq(squadDrafts.status, "suggested")))
        .returning();
      return row ? asDraft(row) : null;
    } catch {
      // The rule already has a pending draft (the one-pending-per-rule index): one in flight at a time.
      return null;
    }
  }

  backToSuggested(id: string, signature: string) {
    return this.settleCreate(id, signature, UNCLAIMED);
  }

  markCreateSubmitted(id: string, signature: string) {
    return this.settleCreate(id, signature, { status: "submitted", prepared: null });
  }

  private async settleCreate(id: string, signature: string, change: Partial<DraftRow>): Promise<"applied" | "superseded"> {
    const rows = await this.db
      .update(squadDrafts)
      .set(change)
      .where(and(eq(squadDrafts.id, id), eq(squadDrafts.status, "pending"), eq(squadDrafts.signature, signature)))
      .returning({ id: squadDrafts.id });
    return rows.length > 0 ? "applied" : "superseded";
  }

  async markSent(id: string, signature: string): Promise<void> {
    await this.db.update(squadDrafts).set({ signature }).where(eq(squadDrafts.id, id));
  }

  async markSubmitted(id: string): Promise<void> {
    await this.db.update(squadDrafts).set({ status: "submitted", prepared: null }).where(eq(squadDrafts.id, id));
  }

  async markFailed(id: string): Promise<void> {
    await this.db.update(squadDrafts).set({ status: "failed" }).where(eq(squadDrafts.id, id));
  }
}

/** Storage that lives for one process (the draft-check script, tests), with the same one-pending-per-rule and one-suggestion-per-rule rules. */
export function memoryDraftStore(): DraftStore & SuggestionStore & { rows: DraftRow[]; closeSuggestions(treasuryId: string, ruleIds: readonly string[]): Promise<number> } {
  const rows: DraftRow[] = [];
  const treasuryOf = (id: string): TreasuryOfDraft => ({ id, address: "", network: "mainnet", multisigAddress: null });
  const same = (r: DraftRow, treasuryId: string, ruleId: string) => r.treasuryId === treasuryId && r.ruleId === ruleId;
  const set = (id: string, change: Partial<DraftRow>) => {
    const row = rows.find((r) => r.id === id);
    if (row) Object.assign(row, change);
  };
  const settleCreate = (id: string, signature: string, change: Partial<DraftRow>): "applied" | "superseded" => {
    const row = rows.find((r) => r.id === id && r.status === "pending" && r.signature === signature);
    if (!row) return "superseded";
    Object.assign(row, change);
    return "applied";
  };
  return {
    rows,
    async reserve(draft) {
      if (draft.ruleId && rows.some((r) => same(r, draft.treasuryId, draft.ruleId as string) && r.status === "pending")) return null;
      const row: DraftRow = { id: crypto.randomUUID(), createdAt: new Date(), signature: null, status: "pending", suggestion: null, createdBy: null, prepared: null, ...draft };
      rows.push(row);
      return asDraft({ ...row });
    },
    async pendingForRule(treasuryId, ruleId) {
      const row = rows.find((r) => same(r, treasuryId, ruleId) && r.status === "pending");
      return row ? asDraft({ ...row }) : null;
    },
    async latestSubmittedForRule(treasuryId, ruleId) {
      const found = rows.filter((r) => same(r, treasuryId, ruleId) && r.status === "submitted").sort((a, b) => (b.transactionIndex ?? 0) - (a.transactionIndex ?? 0))[0];
      return found ? asDraft({ ...found }) : null;
    },
    async openSuggestionForRule(treasuryId, ruleId) {
      const row = rows.find((r) => same(r, treasuryId, ruleId) && r.status === "suggested");
      return row ? asSuggestion({ ...row }) : null;
    },
    async suggest(input) {
      if (rows.some((r) => same(r, input.treasuryId, input.ruleId) && r.status === "suggested")) return null;
      const row: DraftRow = { id: crypto.randomUUID(), createdAt: new Date(), signature: null, status: "suggested", transactionIndex: null, proposalPda: null, createdBy: null, prepared: null, ...input };
      rows.push(row);
      return asSuggestion({ ...row });
    },
    async closeSuggestions(treasuryId, ruleIds) {
      const open = rows.filter((r) => r.treasuryId === treasuryId && r.ruleId !== null && ruleIds.includes(r.ruleId) && r.status === "suggested");
      for (const row of open) Object.assign(row, { status: "closed", prepared: null });
      return open.length;
    },
    async getSuggestion(id) {
      const row = rows.find((r) => r.id === id && (r.status === "suggested" || r.status === "closed") && r.ruleId !== null && r.suggestion !== null);
      return row ? { suggestion: asSuggestion({ ...row }), treasury: treasuryOf(row.treasuryId) } : null;
    },
    async savePrepared(id, prepared) {
      const row = rows.find((r) => r.id === id && r.status === "suggested");
      if (row) row.prepared = prepared;
    },
    async claimForCreate(id, claim) {
      const row = rows.find((r) => r.id === id && r.status === "suggested");
      if (!row || (row.ruleId && rows.some((r) => same(r, row.treasuryId, row.ruleId as string) && r.status === "pending"))) return null;
      Object.assign(row, { ...claim, status: "pending" });
      return asDraft({ ...row });
    },
    async backToSuggested(id, signature) {
      return settleCreate(id, signature, UNCLAIMED);
    },
    async markCreateSubmitted(id, signature) {
      return settleCreate(id, signature, { status: "submitted", prepared: null });
    },
    async markSent(id, signature) {
      set(id, { signature });
    },
    async markSubmitted(id) {
      set(id, { status: "submitted", prepared: null });
    },
    async markFailed(id) {
      set(id, { status: "failed" });
    },
  };
}
