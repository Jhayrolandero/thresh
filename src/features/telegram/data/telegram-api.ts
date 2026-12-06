import { Api } from "grammy";

import type { TelegramApi } from "../domain/telegram-api";
import { urlKeyboard } from "../domain/vote-buttons";

/**
 * grammY's Api for a token. apiRoot replaces https://api.telegram.org (TELEGRAM_API_ROOT): the local e2e
 * points it at a fake Telegram; unset in every real deploy.
 */
export function createBotApi(token: string, apiRoot?: string): Api {
  return new Api(token, apiRoot ? { apiRoot } : undefined);
}

/** The bot's Telegram calls on grammY's Api: the polling bot, the webhook and the workflow steps all use this. */
export function createTelegramApi(api: Api): TelegramApi {
  return {
    async sendMessage(chatId, text, options) {
      // No parse_mode: the text goes out as written, so nothing in it needs escaping.
      await api.sendMessage(chatId, text, {
        reply_parameters: options?.replyToMessageId
          ? { message_id: options.replyToMessageId, allow_sending_without_reply: true }
          : undefined,
        link_preview_options: { is_disabled: true },
      });
    },
    async sendWithButtons(chatId, text, options) {
      const sent = await api.sendMessage(chatId, text, {
        reply_parameters: options.replyToMessageId ? { message_id: options.replyToMessageId, allow_sending_without_reply: true } : undefined,
        link_preview_options: { is_disabled: true },
        reply_markup: {
          inline_keyboard: [
            [
              { text: "Save", callback_data: options.save },
              { text: "Cancel", callback_data: options.cancel },
            ],
          ],
        },
      });
      return sent.message_id;
    },
    async sendChoices(chatId, text, options) {
      const sent = await api.sendMessage(chatId, text, {
        reply_parameters: options.replyToMessageId ? { message_id: options.replyToMessageId, allow_sending_without_reply: true } : undefined,
        link_preview_options: { is_disabled: true },
        // One button to a row unless a row number groups them: treasury names can be long.
        reply_markup: { inline_keyboard: keyboardOf(options.choices) },
      });
      return sent.message_id;
    },
    async editChoices(chatId, messageId, text, choices) {
      await api.editMessageText(chatId, messageId, text, {
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: keyboardOf(choices) },
      });
    },
    async editMessage(chatId, messageId, text, buttons) {
      // No reply_markup: editing without one takes the buttons away.
      await api.editMessageText(chatId, messageId, text, { link_preview_options: { is_disabled: true }, reply_markup: urlKeyboard(buttons) });
    },
    async answerCallback(callbackId, text, options) {
      await api.answerCallbackQuery(callbackId, { text, show_alert: options?.alert });
    },
    async isAdmin(chatId, userId) {
      const member = await api.getChatMember(chatId, userId);
      return member.status === "creator" || member.status === "administrator";
    },
    async sendTyping(chatId) {
      await api.sendChatAction(chatId, "typing");
    },
    async sendPlaceholder(chatId, text, replyToMessageId) {
      const sent = await api.sendMessage(chatId, text, {
        reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true },
        link_preview_options: { is_disabled: true },
      });
      return sent.message_id;
    },
    async deleteMessage(chatId, messageId) {
      await api.deleteMessage(chatId, messageId);
    },
  };
}

/** Buttons with the same row number share one row, in order; a button without one has a row to itself. */
function keyboardOf(choices: readonly { label: string; data: string; row?: number }[]): { text: string; callback_data: string }[][] {
  const rows: { text: string; callback_data: string }[][] = [];
  let last: number | undefined;
  for (const choice of choices) {
    const button = { text: choice.label, callback_data: choice.data };
    if (choice.row !== undefined && choice.row === last) rows[rows.length - 1].push(button);
    else rows.push([button]);
    last = choice.row;
  }
  return rows;
}
