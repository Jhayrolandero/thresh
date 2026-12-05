import type { Api } from "grammy";

import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import { createBotApi } from "@/features/telegram/data/telegram-api";
import { readSendingBotToken, readTelegramApiRoot } from "@/features/telegram/data/telegram-env";
import { urlKeyboard, type UrlButton } from "@/features/telegram/domain/vote-buttons";

export type TelegramPoster = {
  /** The group a treasury is linked to; null when it has none. */
  groupOf(treasuryId: string): Promise<number | null>;
  /** How many treasuries the group follows (alerts name their treasury when it is more than one). */
  groupSize(chatId: number): Promise<number>;
  /** Posts text to a group, with link buttons under it (a vote's), and returns the message id. Throws when Telegram refuses. */
  post(chatId: number, text: string, buttons?: readonly UrlButton[]): Promise<number>;
};

type Env = Record<string, string | undefined>;

/**
 * The client alerts are posted with: the production bot only on Vercel's production deployment, the dev bot
 * everywhere else (readSendingBotToken), so a preview never posts to real groups as the production bot.
 */
export function alertBotApi(env: Env = process.env): Api {
  return createBotApi(readSendingBotToken(env), readTelegramApiRoot(env));
}

/**
 * Posts alerts with grammY's Api, the same library as the bot. Plain text (no
 * parse mode, so nothing needs escaping) and no link preview. The token is read
 * when a post is made, and never put in an error.
 */
export function createTelegramPoster(telegram: Pick<TelegramRepository, "findByTreasury" | "listByChat">, makeApi: () => Pick<Api, "sendMessage"> = () => alertBotApi()): TelegramPoster {
  return {
    async groupOf(treasuryId) {
      return (await telegram.findByTreasury(treasuryId))?.chatId ?? null;
    },
    async groupSize(chatId) {
      return (await telegram.listByChat(chatId)).length;
    },
    async post(chatId, text, buttons) {
      const message = await makeApi().sendMessage(chatId, text, { link_preview_options: { is_disabled: true }, reply_markup: urlKeyboard(buttons) });
      return message.message_id;
    },
  };
}
