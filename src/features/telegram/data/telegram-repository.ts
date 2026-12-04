import { and, desc, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";

import { linkCodes, telegramLinks } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { TelegramLink } from "../domain/telegram-link";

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
  async issueCode(input: { treasuryId: string; code: string; expiresAt: Date; now?: Date }): Promise<void> {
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
   * Uses a code once: the treasury it was for, or null when it is unknown,
   * used or expired. One statement, so two groups sending the same code
   * cannot both win.
   */
  async redeemCode(code: string, now: Date): Promise<string | null> {
    const [row] = await this.db
      .update(linkCodes)
      .set({ usedAt: now })
      .where(and(eq(linkCodes.code, code), isNull(linkCodes.usedAt), gt(linkCodes.expiresAt, now)))
      .returning({ treasuryId: linkCodes.treasuryId });
    return row?.treasuryId ?? null;
  }

  /** Links a treasury to a group, replacing the group it had. */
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

  /** The treasury a group talks about. The schema allows a group on two treasuries; the newest link wins. */
  async findByChat(chatId: number): Promise<TelegramLink | null> {
    const [row] = await this.db
      .select()
      .from(telegramLinks)
      .where(eq(telegramLinks.chatId, chatId))
      .orderBy(desc(telegramLinks.linkedAt))
      .limit(1);
    return row ? toLink(row) : null;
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
