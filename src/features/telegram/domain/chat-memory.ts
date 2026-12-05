import { MAX_CHAT_TEXT, type ChatTurn } from "@/features/agent/domain/chat-history";

/** Turns kept per chat: the member's questions to the bot and the bot's replies, newest last (user, 2026-12-05: about ten). */
export const MEMORY_TURNS = 10;
/** A turn older than this is forgotten (user, 2026-12-05: within about 24 hours). */
export const MEMORY_TTL_MS = 24 * 60 * 60 * 1000;
/** Chats remembered at once by the in-memory version: the least recently used is dropped past this (our choice). */
export const MEMORY_MAX_CHATS = 500;

/**
 * What Thresh remembers of its own conversation in each chat. Only messages addressed to the bot and its
 * answers go in. The bot keeps it in Neon (data/chat-turn-repository: every instance and step sees the
 * same memory; user, 2026-12-05, durable bot design); createChatMemory below is the in-memory version for tests.
 */
export type ChatMemory = {
  /** The chat's recent turns, oldest first, as chat history for the agent. */
  recall(chatId: number): Promise<ChatTurn[]>;
  /** One answered question: what the member asked and what the group was shown. */
  remember(chatId: number, exchange: { question: string; answer: string }): Promise<void>;
};

/** The two turns of one exchange, each cut to what the chat history keeps. */
export const exchangeTurns = (exchange: { question: string; answer: string }): ChatTurn[] => [
  { role: "user", text: exchange.question.slice(0, MAX_CHAT_TEXT) },
  { role: "assistant", text: exchange.answer.slice(0, MAX_CHAT_TEXT) },
];

type Stored = ChatTurn & { at: number };

/** The memory in this process only (a restart forgets it), with the clock injected. */
export function createChatMemory({ now, turns = MEMORY_TURNS, ttlMs = MEMORY_TTL_MS, maxChats = MEMORY_MAX_CHATS }: { now: () => number; turns?: number; ttlMs?: number; maxChats?: number }): ChatMemory {
  const chats = new Map<number, Stored[]>();

  const fresh = (chatId: number): Stored[] => (chats.get(chatId) ?? []).filter((turn) => turn.at > now() - ttlMs).slice(-turns);

  return {
    async recall(chatId) {
      return fresh(chatId).map(({ role, text }) => ({ role, text }));
    },
    async remember(chatId, exchange) {
      const at = now();
      const kept = [...fresh(chatId), ...exchangeTurns(exchange).map((turn) => ({ ...turn, at }))].slice(-turns);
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
