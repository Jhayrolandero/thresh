import { Bot, type Context } from "grammy";
import type { BotFullInfo } from "grammy/types";

import type { MessageHandler, TelegramApi } from "../application/handle-message";
import type { BotIdentity, ChatKind, IncomingMessage } from "../domain/telegram-message";

type TextMessage = NonNullable<Context["message"]> & { text: string };

const CHAT_KINDS: readonly string[] = ["private", "group", "supergroup", "channel"];

/** grammY's message, reduced to what the handler reads. */
export function toIncoming(message: TextMessage): IncomingMessage {
  const replyTo = message.reply_to_message;
  return {
    chatId: message.chat.id,
    chatKind: (CHAT_KINDS.includes(message.chat.type) ? message.chat.type : "channel") as ChatKind,
    chatTitle: "title" in message.chat ? message.chat.title : undefined,
    messageId: message.message_id,
    text: message.text,
    entities: (message.entities ?? []).map((entity) => ({
      type: entity.type,
      offset: entity.offset,
      length: entity.length,
      userId: entity.type === "text_mention" ? entity.user.id : undefined,
    })),
    replyTo: replyTo ? { fromUserId: replyTo.from?.id, text: replyTo.text } : undefined,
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
    async sendTyping(chatId) {
      await api.sendChatAction(chatId, "typing");
    },
  };
}

/**
 * The bot: routes text messages to the handler. The update handling lives in
 * application/handle-message, so a webhook route can build the same bot and
 * call webhookCallback(bot) at deploy time. botInfo skips the getMe call
 * (tests); without it grammY asks Telegram once.
 */
export function createBot(
  token: string,
  options: { build: (api: TelegramApi, bot: BotIdentity) => MessageHandler; botInfo?: BotFullInfo },
): Bot {
  const bot = new Bot(token, options.botInfo ? { botInfo: options.botInfo } : undefined);
  let handler: MessageHandler | undefined;
  bot.on("message:text", async (ctx) => {
    if (!handler) {
      // Every bot has a username (BotFather requires one); the type only says it is optional.
      if (!ctx.me.username) throw new Error("the bot has no username");
      handler = options.build(toApi(ctx.api), { id: ctx.me.id, username: ctx.me.username });
    }
    await handler(toIncoming(ctx.message));
  });
  return bot;
}
