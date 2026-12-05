import { Bot, type Context } from "grammy";
import type { BotFullInfo } from "grammy/types";

import type { CallbackHandler } from "../application/handle-callback";
import type { MessageHandler, TelegramApi } from "../application/handle-message";
import type { BotIdentity, ChatKind, IncomingCallback, IncomingMessage, Sender } from "../domain/telegram-message";
import { urlKeyboard } from "../domain/vote-buttons";

type TextMessage = NonNullable<Context["message"]> & { text: string };

const CHAT_KINDS: readonly string[] = ["private", "group", "supergroup", "channel"];

function toSender(user: { id: number; username?: string; first_name: string; last_name?: string }): Sender {
  return { id: user.id, username: user.username, name: [user.first_name, user.last_name].filter(Boolean).join(" ") };
}

/** grammY's message, reduced to what the handler reads. */
export function toIncoming(message: TextMessage): IncomingMessage {
  const replyTo = message.reply_to_message;
  return {
    chatId: message.chat.id,
    chatKind: (CHAT_KINDS.includes(message.chat.type) ? message.chat.type : "channel") as ChatKind,
    chatTitle: "title" in message.chat ? message.chat.title : undefined,
    messageId: message.message_id,
    from: message.from ? toSender(message.from) : undefined,
    text: message.text,
    entities: (message.entities ?? []).map((entity) => ({
      type: entity.type,
      offset: entity.offset,
      length: entity.length,
      userId: entity.type === "text_mention" ? entity.user.id : undefined,
    })),
    replyTo: replyTo ? { fromUserId: replyTo.from?.id, messageId: replyTo.message_id, text: replyTo.text } : undefined,
  };
}

function toApi(api: Context["api"]): TelegramApi {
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
        // One button to a row: treasury names can be long.
        reply_markup: { inline_keyboard: options.choices.map((choice) => [{ text: choice.label, callback_data: choice.data }]) },
      });
      return sent.message_id;
    },
    async editChoices(chatId, messageId, text, choices) {
      await api.editMessageText(chatId, messageId, text, {
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: choices.map((choice) => [{ text: choice.label, callback_data: choice.data }]) },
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

/** The bot's handlers: a message to answer, and a tap on a Save or Cancel button. */
export type BotHandlers = { message: MessageHandler; callback: CallbackHandler };

/** The tap, reduced to what the handler reads. Null for a tap on a message the bot can no longer see. */
export function toCallback(query: NonNullable<Context["callbackQuery"]>): IncomingCallback | null {
  const message = query.message;
  if (!message || query.data === undefined) return null;
  return { id: query.id, chatId: message.chat.id, messageId: message.message_id, data: query.data, from: toSender(query.from) };
}

/**
 * The bot: routes text messages to the handler. The update handling lives in
 * application/handle-message, so a webhook route can build the same bot and
 * call webhookCallback(bot) at deploy time. botInfo skips the getMe call
 * (tests); without it grammY asks Telegram once.
 */
export function createBot(
  token: string,
  options: { build: (api: TelegramApi, bot: BotIdentity) => BotHandlers; botInfo?: BotFullInfo },
): Bot {
  const bot = new Bot(token, options.botInfo ? { botInfo: options.botInfo } : undefined);
  let handlers: BotHandlers | undefined;
  const handlersFor = (ctx: Context) => {
    if (!handlers) {
      // Every bot has a username (BotFather requires one); the type only says it is optional.
      if (!ctx.me.username) throw new Error("the bot has no username");
      handlers = options.build(toApi(ctx.api), { id: ctx.me.id, username: ctx.me.username });
    }
    return handlers;
  };
  bot.on("message:text", async (ctx) => {
    await handlersFor(ctx).message(toIncoming(ctx.message));
  });
  bot.on("callback_query:data", async (ctx) => {
    const callback = toCallback(ctx.callbackQuery);
    // A tap on a message too old for the bot to see: end the spinner and do nothing.
    if (!callback) return void (await ctx.answerCallbackQuery().catch(() => {}));
    await handlersFor(ctx).callback(callback);
  });
  return bot;
}
