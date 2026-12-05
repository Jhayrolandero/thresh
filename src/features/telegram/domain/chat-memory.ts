import { MAX_CHAT_TEXT, type ChatTurn } from "@/features/agent/domain/chat-history";

/** Turns kept per chat: the member's questions to the bot and the bot's replies, newest last (user, 2026-12-05: about ten). */
export const MEMORY_TURNS = 10;
/** A turn older than this is forgotten (user, 2026-12-05: within about 24 hours). */
export const MEMORY_TTL_MS = 24 * 60 * 60 * 1000;
/** Chats remembered at once: the least recently used is dropped past this, so a busy bot never grows without limit (our choice). */
export const MEMORY_MAX_CHATS = 500;

type Stored = ChatTurn & { at: number };

/**
 * What Thresh remembers of its own conversation in each chat, in this process's memory only (nothing is stored
 * in the database, and a restart forgets it). Only messages addressed to the bot and its answers go in.
 */
export function createChatMemory({ now, turns = MEMORY_TURNS, ttlMs = MEMORY_TTL_MS, maxChats = MEMORY_MAX_CHATS }: { now: () => number; turns?: number; ttlMs?: number; maxChats?: number }) {
  const chats = new Map<number, Stored[]>();

  const fresh = (chatId: number): Stored[] => (chats.get(chatId) ?? []).filter((turn) => turn.at > now() - ttlMs).slice(-turns);

  return {
    /** The chat's recent turns, oldest first, as chat history for the agent. */
    recall(chatId: number): ChatTurn[] {
      return fresh(chatId).map(({ role, text }) => ({ role, text }));
    },
    /** One answered question: what the member asked and what the group was shown. */
    remember(chatId: number, exchange: { question: string; answer: string }): void {
      const at = now();
      const kept = [...fresh(chatId), { role: "user" as const, text: exchange.question.slice(0, MAX_CHAT_TEXT), at }, { role: "assistant" as const, text: exchange.answer.slice(0, MAX_CHAT_TEXT), at }].slice(-turns);
      // Re-inserted last: the map's order is the order of use.
      chats.delete(chatId);
      chats.set(chatId, kept);
      for (const oldest of chats.keys()) {
        if (chats.size <= maxChats) break;
        chats.delete(oldest);
      }
    },
  };
}

export type ChatMemory = ReturnType<typeof createChatMemory>;
