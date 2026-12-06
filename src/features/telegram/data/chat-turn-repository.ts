import { and, desc, eq, gt, lte, notInArray, or } from "drizzle-orm";

import type { ChatTurn } from "@/features/agent/domain/chat-history";
import { telegramChatTurns } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import { MEMORY_TTL_MS, MEMORY_TURNS, exchangeTurns, type ChatMemory } from "../domain/chat-memory";

/**
 * The chat memory in Neon (telegram_chat_turns), so a workflow step on any instance recalls what an earlier
 * one remembered. Holds the last 10 turns of each chat within 24 hours; writing a turn drops every turn past
 * that, in any chat, so the table holds about one day of questions.
 */
export class ChatTurnRepository implements ChatMemory {
  constructor(
    private readonly db: TreasuryDb,
    private readonly now: () => number = Date.now,
    private readonly limits: { turns: number; ttlMs: number } = { turns: MEMORY_TURNS, ttlMs: MEMORY_TTL_MS },
  ) {}

  async recall(chatId: number): Promise<ChatTurn[]> {
    const rows = await this.db
      .select({ role: telegramChatTurns.role, text: telegramChatTurns.text })
      .from(telegramChatTurns)
      .where(and(eq(telegramChatTurns.chatId, chatId), gt(telegramChatTurns.at, new Date(this.now() - this.limits.ttlMs))))
      .orderBy(desc(telegramChatTurns.id))
      .limit(this.limits.turns);
    return rows.reverse();
  }

  async remember(chatId: number, exchange: { question: string; answer: string }): Promise<void> {
    const at = new Date(this.now());
    // One statement, question first: the identity column keeps the pair in order.
    await this.db.insert(telegramChatTurns).values(exchangeTurns(exchange).map((turn) => ({ chatId, role: turn.role, text: turn.text, at })));
    const newest = this.db.select({ id: telegramChatTurns.id }).from(telegramChatTurns).where(eq(telegramChatTurns.chatId, chatId)).orderBy(desc(telegramChatTurns.id)).limit(this.limits.turns);
    await this.db
      .delete(telegramChatTurns)
      .where(or(lte(telegramChatTurns.at, new Date(at.getTime() - this.limits.ttlMs)), and(eq(telegramChatTurns.chatId, chatId), notInArray(telegramChatTurns.id, newest))));
  }
}
