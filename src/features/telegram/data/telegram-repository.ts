import { and, asc, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";

import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { proposedActionSchema } from "@/features/agent/domain/proposed-action";
import { linkCodes, telegramActions, telegramLinks } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { PendingAction } from "../domain/pending-action";
import type { TelegramLink } from "../domain/telegram-link";

export type RedeemedCode = { treasuryId: string; issuedByWallet: string | null };

/** Thrown by issueCode when the random code is already taken: the caller draws another. */
export class LinkCodeTakenError extends Error {}

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(error: unknown): boolean {
  // Drivers differ in where they put the code (PGlite and Postgres: on the error or on its cause).
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

/** Link codes and the Telegram groups they link. Statements are single and atomic: the Neon HTTP driver has no transactions. */
export class TelegramRepository {
  constructor(private readonly db: TreasuryDb) {}

  /**
   * Stores a code. Several can be live at once (two tabs, or a code from
   * telegram:check next to the page's): issuing only sweeps the treasury's
   * used and expired ones, so the table does not grow with every page load.
   */
  async issueCode(input: { treasuryId: string; code: string; expiresAt: Date; now?: Date; issuedByWallet?: string | null }): Promise<void> {
    const { now = new Date(), ...row } = input;
    await this.db
      .delete(linkCodes)
      .where(and(eq(linkCodes.treasuryId, row.treasuryId), or(isNotNull(linkCodes.usedAt), lte(linkCodes.expiresAt, now))));
    try {
      await this.db.insert(linkCodes).values(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new LinkCodeTakenError();
      throw error;
    }
  }

  /**
   * Uses a code once: the treasury it was for and the wallet that asked for it (null for a code made
   * by a script), or null when it is unknown, used or expired. One statement, so two groups
   * sending the same code cannot both win.
   */
  async redeemCode(code: string, now: Date): Promise<RedeemedCode | null> {
    const [row] = await this.db
      .update(linkCodes)
      .set({ usedAt: now })
      .where(and(eq(linkCodes.code, code), isNull(linkCodes.usedAt), gt(linkCodes.expiresAt, now)))
      .returning({ treasuryId: linkCodes.treasuryId, issuedByWallet: linkCodes.issuedByWallet });
    return row ?? null;
  }

  /** Links a treasury to a group, replacing the group it had; the group's other treasuries stay linked. */
  async link(input: { treasuryId: string; chatId: number; chatTitle: string; now: Date }): Promise<TelegramLink> {
    const [row] = await this.db
      .insert(telegramLinks)
      .values({ treasuryId: input.treasuryId, chatId: input.chatId, chatTitle: input.chatTitle, linkedAt: input.now })
      .onConflictDoUpdate({
        target: telegramLinks.treasuryId,
        set: { chatId: input.chatId, chatTitle: input.chatTitle, linkedAt: input.now },
      })
      .returning();
    return toLink(row);
  }

  async findByTreasury(treasuryId: string): Promise<TelegramLink | null> {
    const [row] = await this.db.select().from(telegramLinks).where(eq(telegramLinks.treasuryId, treasuryId));
    return row ? toLink(row) : null;
  }

  /** Every treasury a group follows, the one linked first first. A group may follow any number; a treasury posts to one group. */
  async listByChat(chatId: number): Promise<TelegramLink[]> {
    const rows = await this.db.select().from(telegramLinks).where(eq(telegramLinks.chatId, chatId)).orderBy(asc(telegramLinks.linkedAt), asc(telegramLinks.id));
    return rows.map(toLink);
  }

  /** Stores a proposed change, waiting for an admin's tap. */
  async createAction(input: { treasuryId: string; chatId: number; requestedBy: number; action: ProposedAction; expiresAt: Date }): Promise<PendingAction> {
    const [row] = await this.db.insert(telegramActions).values(input).returning();
    return toAction(row) as PendingAction;
  }

  /** Remembers the bot message the buttons are on. */
  async setActionMessage(id: string, messageId: number): Promise<void> {
    await this.db.update(telegramActions).set({ messageId }).where(eq(telegramActions.id, id));
  }

  /** Null when unknown, or when its stored change cannot be read (it is never run then). */
  async getAction(id: string): Promise<PendingAction | null> {
    const [row] = await this.db.select().from(telegramActions).where(eq(telegramActions.id, id));
    return row ? toAction(row) : null;
  }

  /**
   * The one tap that counts: moves a pending, unexpired action to "running"
   * (Save) or "cancelled" (Cancel) and returns it; null for every later tap
   * and for an expired one. One statement, so two admins tapping together
   * cannot both win.
   */
  async claimAction(id: string, to: "running" | "cancelled", by: number, now: Date): Promise<PendingAction | null> {
    const [row] = await this.db
      .update(telegramActions)
      .set({ status: to, resolvedBy: by, resolvedAt: now })
      .where(and(eq(telegramActions.id, id), eq(telegramActions.status, "pending"), gt(telegramActions.expiresAt, now)))
      .returning();
    return row ? toAction(row) : null;
  }

  /** How a claimed action ended. */
  async finishAction(id: string, status: "saved" | "failed", now: Date): Promise<void> {
    await this.db
      .update(telegramActions)
      .set({ status, resolvedAt: now })
      .where(and(eq(telegramActions.id, id), eq(telegramActions.status, "running")));
  }

  /** Marks a pending action past its time as expired; whether it was still pending. */
  async expireAction(id: string, now: Date): Promise<boolean> {
    const rows = await this.db
      .update(telegramActions)
      .set({ status: "expired", resolvedAt: now })
      .where(and(eq(telegramActions.id, id), eq(telegramActions.status, "pending"), lte(telegramActions.expiresAt, now)))
      .returning({ id: telegramActions.id });
    return rows.length > 0;
  }

  /** Whether a link was removed. */
  async unlink(treasuryId: string): Promise<boolean> {
    const removed = await this.db.delete(telegramLinks).where(eq(telegramLinks.treasuryId, treasuryId)).returning({ id: telegramLinks.id });
    return removed.length > 0;
  }
}

function toLink(row: typeof telegramLinks.$inferSelect): TelegramLink {
  return { treasuryId: row.treasuryId, chatId: row.chatId, chatTitle: row.chatTitle, linkedAt: row.linkedAt };
}

function toAction(row: typeof telegramActions.$inferSelect): PendingAction | null {
  const parsed = proposedActionSchema.safeParse(row.action);
  if (!parsed.success) return null;
  return {
    id: row.id,
    treasuryId: row.treasuryId,
    chatId: row.chatId,
    requestedBy: row.requestedBy,
    // The check inside a rule is JSON here: the rules feature parses it again when the rule is saved.
    action: parsed.data as ProposedAction,
    status: row.status,
    messageId: row.messageId,
    expiresAt: row.expiresAt,
  };
}
