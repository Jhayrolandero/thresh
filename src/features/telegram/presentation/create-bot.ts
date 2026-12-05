import { Bot, type Context } from "grammy";
import type { BotFullInfo, Update } from "grammy/types";

import type { CallbackHandler } from "../application/handle-callback";
import type { MessageHandler } from "../application/handle-message";
import { createTelegramApi } from "../data/telegram-api";
import type { TelegramApi } from "../domain/telegram-api";
import type { BotIdentity, ChatKind, IncomingCallback, IncomingMessage, Sender } from "../domain/telegram-message";

type TextMessage = NonNullable<Context["message"]> & { text: string };

const CHAT_KINDS: readonly string[] = ["private", "group", "supergroup", "channel"];

function toSender(user: { id: number; username?: string; first_name: string; last_name?: string }): Sender {
  return { id: user.id, username: user.username, name: [user.first_name, user.last_name].filter(Boolean).join(" ") };
}

/** grammY's message, reduced to what the handler reads. */
export function toIncoming(message: TextMessage, updateId?: number): IncomingMessage {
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
    ...(updateId === undefined ? {} : { updateId }),
  };
}

/** The bot's handlers: a message to answer, and a tap on a Save or Cancel button. */
export type BotHandlers = { message: MessageHandler; callback: CallbackHandler };

/** The tap, reduced to what the handler reads. Null for a tap on a message the bot can no longer see. */
export function toCallback(query: NonNullable<Context["callbackQuery"]>, updateId?: number): IncomingCallback | null {
  const message = query.message;
  if (!message || query.data === undefined) return null;
  return { id: query.id, chatId: message.chat.id, messageId: message.message_id, data: query.data, from: toSender(query.from), ...(updateId === undefined ? {} : { updateId }) };
}

/**
 * The polling bot: routes text messages and taps to the handlers. The update handling lives in
 * application/, so the webhook route (presentation/webhook-route) feeds the same handlers. botInfo skips
 * the getMe call (tests); without it grammY asks Telegram once. intercept sees every update first and
 * returns true when it handled it elsewhere (pnpm bot forwarding to a local webhook).
 */
export function createBot(
  token: string,
  options: { build: (api: TelegramApi, bot: BotIdentity) => BotHandlers; botInfo?: BotFullInfo; apiRoot?: string; intercept?: (update: Update) => Promise<boolean> },
): Bot {
  const config = { ...(options.botInfo ? { botInfo: options.botInfo } : {}), ...(options.apiRoot ? { client: { apiRoot: options.apiRoot } } : {}) };
  const bot = new Bot(token, config);
  const intercept = options.intercept;
  if (intercept) bot.use(async (ctx, next) => (await intercept(ctx.update)) ? undefined : next());
  let handlers: BotHandlers | undefined;
  const handlersFor = (ctx: Context) => {
    if (!handlers) {
      // Every bot has a username (BotFather requires one); the type only says it is optional.
      if (!ctx.me.username) throw new Error("the bot has no username");
      handlers = options.build(createTelegramApi(ctx.api), { id: ctx.me.id, username: ctx.me.username });
    }
    return handlers;
  };
  bot.on("message:text", async (ctx) => {
    await handlersFor(ctx).message(toIncoming(ctx.message, ctx.update.update_id));
  });
  bot.on("callback_query:data", async (ctx) => {
    const callback = toCallback(ctx.callbackQuery, ctx.update.update_id);
    // A tap on a message too old for the bot to see: end the spinner and do nothing.
    if (!callback) return void (await ctx.answerCallbackQuery().catch(() => {}));
    await handlersFor(ctx).callback(callback);
  });
  return bot;
}
