import { Api } from "grammy";

import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import { readBotToken } from "@/features/telegram/data/telegram-env";

export type TelegramPoster = {
  /** The group a treasury is linked to; null when it has none. */
  groupOf(treasuryId: string): Promise<number | null>;
  /** How many treasuries the group follows (alerts name their treasury when it is more than one). */
  groupSize(chatId: number): Promise<number>;
  /** Posts text to a group and returns the message id. Throws when Telegram refuses. */
  post(chatId: number, text: string): Promise<number>;
};

/**
 * Posts alerts with grammY's Api, the same library as the bot. Plain text (no
 * parse mode, so nothing needs escaping) and no link preview. The token is read
 * when a post is made, and never put in an error.
 */
export function createTelegramPoster(telegram: Pick<TelegramRepository, "findByTreasury" | "listByChat">, makeApi: () => Pick<Api, "sendMessage"> = () => new Api(readBotToken())): TelegramPoster {
  return {
    async groupOf(treasuryId) {
      return (await telegram.findByTreasury(treasuryId))?.chatId ?? null;
    },
    async groupSize(chatId) {
      return (await telegram.listByChat(chatId)).length;
    },
    async post(chatId, text) {
      const message = await makeApi().sendMessage(chatId, text, { link_preview_options: { is_disabled: true } });
      return message.message_id;
    },
  };
}
