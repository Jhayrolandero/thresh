import { and, asc, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";

import type { ProposedAction, RuleChoice } from "@/features/agent/domain/proposed-action";
import { RULE_CHANGES, proposedActionSchema } from "@/features/agent/domain/proposed-action";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { linkCodes, telegramActions, telegramChoices, telegramLinks } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { PendingAction } from "../domain/pending-action";
import type { TelegramLink } from "../domain/telegram-link";
import { choiceKindOf, type RuleChoiceRequest } from "../domain/rule-choice";
import type { TreasuryChoiceRequest } from "../domain/treasury-choice";

/** A stored "Which treasury?" or "Which rule?" question. */
export type StoredChoice = TreasuryChoiceRequest | RuleChoiceRequest;

/** The rule question's stored part: what to offer, and which change when it is not a vote. */
const ruleChoiceSchema = z.object({
  network: z.enum(SOLANA_NETWORKS),
  change: z.enum(RULE_CHANGES).nullable(),
  rules: z.array(z.object({ id: z.string(), text: z.string(), reading: z.string().nullable().optional() })).min(1),
});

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

  /**
   * Stores a proposed change once per request key (a workflow step id plus the proposal's position): a
   * retried step gets back the row its first attempt made, messageId and all, and does not send it again.
   */
  async createActionOnce(input: { treasuryId: string; chatId: number; requestedBy: number; action: ProposedAction; expiresAt: Date; requestKey: string }): Promise<PendingAction> {
    const [row] = await this.db.insert(telegramActions).values(input).onConflictDoNothing({ target: telegramActions.requestKey }).returning();
    const stored = row ?? (await this.db.select().from(telegramActions).where(eq(telegramActions.requestKey, input.requestKey)))[0];
    return toAction(stored) as PendingAction;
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

  /**
   * Stores a "Which treasury?" question, waiting for a tap. Sweeps the chat's expired ones first, so the
   * table does not grow with every ambiguous question.
   */
  async createChoice(input: {
    chatId: number;
    askedBy: number | null;
    messageId: number;
    text: string;
    replyTo: { text: string; messageId: number } | null;
    treasuryIds: readonly string[];
    expiresAt: Date;
    now: Date;
    /** A workflow step's id: a retried step gets back the question its first attempt made (see insertChoice). */
    requestKey?: string;
  }): Promise<TreasuryChoiceRequest> {
    const row = await this.insertChoice(input.chatId, input.now, input.requestKey, {
      chatId: input.chatId,
      askedBy: input.askedBy,
      messageId: input.messageId,
      text: input.text,
      replyToText: input.replyTo?.text ?? null,
      replyToMessageId: input.replyTo?.messageId ?? null,
      treasuryIds: [...input.treasuryIds],
      expiresAt: input.expiresAt,
    });
    return toChoice(row) as TreasuryChoiceRequest;
  }

  /**
   * Stores a "Which rule?" question, waiting for a tap: the rules it offers (our ids and words) and what
   * was asked for, so the tap makes the proposals without asking the model again. Sweeps like createChoice.
   */
  async createRuleChoice(input: {
    chatId: number;
    askedBy: number;
    messageId: number;
    text: string;
    treasuryId: string;
    choice: RuleChoice;
    expiresAt: Date;
    now: Date;
    requestKey?: string;
  }): Promise<RuleChoiceRequest> {
    const { action, network, rules } = input.choice;
    const row = await this.insertChoice(input.chatId, input.now, input.requestKey, {
      chatId: input.chatId,
      askedBy: input.askedBy,
      messageId: input.messageId,
      text: input.text,
      treasuryIds: [input.treasuryId],
      kind: choiceKindOf(action),
      ruleChoice: { network, change: action === "vote" ? null : action, rules },
      expiresAt: input.expiresAt,
    });
    const stored = toChoice(row);
    if (stored?.kind === "treasury" || !stored) throw new Error("the rule question could not be stored");
    return stored;
  }

  /**
   * Stores a question after sweeping the chat's expired ones. With a request key it is stored once: a retried
   * step gets back the row its first attempt made (picker message and all), so one request never has two
   * usable questions. One statement each, as everywhere here (no transactions on the Neon HTTP driver).
   */
  private async insertChoice(chatId: number, now: Date, requestKey: string | undefined, values: Omit<typeof telegramChoices.$inferInsert, "requestKey">) {
    await this.db.delete(telegramChoices).where(and(eq(telegramChoices.chatId, chatId), lte(telegramChoices.expiresAt, now)));
    if (requestKey === undefined) return (await this.db.insert(telegramChoices).values(values).returning())[0];
    const [row] = await this.db
      .insert(telegramChoices)
      .values({ ...values, requestKey })
      .onConflictDoNothing({ target: telegramChoices.requestKey, where: isNotNull(telegramChoices.requestKey) })
      .returning();
    return row ?? (await this.db.select().from(telegramChoices).where(eq(telegramChoices.requestKey, requestKey)))[0];
  }

  /** Remembers the bot message the buttons are on, so a retried step does not send them again. */
  async setChoiceMessage(id: string, pickerMessageId: number): Promise<void> {
    await this.db.update(telegramChoices).set({ pickerMessageId }).where(eq(telegramChoices.id, id));
  }

  /** Null when unknown (or swept), or when a rule question's stored part cannot be read. Expired and picked ones are returned: the caller says which. */
  async getChoice(id: string): Promise<StoredChoice | null> {
    const [row] = await this.db.select().from(telegramChoices).where(eq(telegramChoices.id, id));
    return row ? toChoice(row) : null;
  }

  /**
   * The one tap that counts: moves a pending, unexpired question to "picked" and returns it; null for every
   * later tap and for an expired one. One statement, so two fast taps cannot both win.
   */
  async claimChoice(id: string, now: Date): Promise<StoredChoice | null> {
    const [row] = await this.db
      .update(telegramChoices)
      .set({ status: "picked", resolvedAt: now })
      .where(and(eq(telegramChoices.id, id), eq(telegramChoices.status, "pending"), gt(telegramChoices.expiresAt, now)))
      .returning();
    return row ? toChoice(row) : null;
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

function toChoice(row: typeof telegramChoices.$inferSelect): StoredChoice | null {
  const ids = Array.isArray(row.treasuryIds) ? row.treasuryIds.filter((id): id is string => typeof id === "string") : [];
  if (row.kind !== "treasury") {
    const stored = ruleChoiceSchema.safeParse(row.ruleChoice);
    if (!stored.success || ids.length !== 1) return null;
    const { network, change, rules } = stored.data;
    const action = row.kind === "vote_rule" ? "vote" : change;
    if (action === null) return null;
    return { kind: row.kind, id: row.id, chatId: row.chatId, askedBy: row.askedBy, messageId: row.messageId, treasuryId: ids[0], network, action, rules, pickerMessageId: row.pickerMessageId, status: row.status, expiresAt: row.expiresAt };
  }
  return {
    kind: "treasury",
    id: row.id,
    chatId: row.chatId,
    askedBy: row.askedBy,
    messageId: row.messageId,
    text: row.text,
    replyTo: row.replyToText !== null && row.replyToMessageId !== null ? { text: row.replyToText, messageId: row.replyToMessageId } : null,
    treasuryIds: ids,
    pickerMessageId: row.pickerMessageId,
    status: row.status,
    expiresAt: row.expiresAt,
  };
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
