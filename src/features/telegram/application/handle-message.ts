import { MAX_CHAT_TEXT } from "@/features/agent/domain/chat-history";
import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { TelegramRepository } from "../data/telegram-repository";
import type { ChatLimiter } from "../domain/chat-limiter";
import {
  ANSWER_FAILED_LINE,
  BAD_CODE_LINE,
  BUSY_LINE,
  EMPTY_QUESTION_LINE,
  HOURLY_LINE,
  LINK_FAILED_LINE,
  NOT_LINKED_LINE,
  NO_CODE_LINE,
  PRIVATE_CHAT_LINE,
  linkedLine,
} from "../domain/copy";
import { parseLinkCode } from "../domain/link-code";
import {
  isAddressedToBot,
  isGroupChat,
  parseCommand,
  stripMention,
  type BotIdentity,
  type IncomingMessage,
} from "../domain/telegram-message";
import type { AskThresh } from "./ask-thresh";

/** What the bot needs from Telegram: send a message, show "typing". */
export type TelegramApi = {
  sendMessage(chatId: number, text: string, options?: { replyToMessageId?: number }): Promise<void>;
  sendTyping(chatId: number): Promise<void>;
};

export type MessageHandlerDeps = {
  bot: BotIdentity;
  api: TelegramApi;
  telegram: Pick<TelegramRepository, "redeemCode" | "link" | "findByChat">;
  treasuries: Pick<TreasuryRepository, "getById">;
  ask: AskThresh;
  limiter: ChatLimiter;
  now: () => number;
  /**
   * Where a question's answer runs. A long answer must not hold up the next
   * update (a /link in another group): the default lets it run on its own;
   * a serverless webhook passes waitUntil so the platform keeps it alive.
   */
  background?: (work: Promise<void>) => void;
};

/** Looks like "Treasury 8sjM…4bUJ" when the member never named it. */
const labelOf = (treasury: WatchedTreasury) => treasury.label ?? shortenAddress(treasury.address);

/**
 * One incoming message: link a group (/start or /link with a code), answer a
 * question to the bot, or ignore it. Never throws for a Telegram or agent
 * failure: those are logged by the caller's bot.catch only when they escape.
 */
export function createMessageHandler(deps: MessageHandlerDeps) {
  const background = deps.background ?? ((work: Promise<void>) => void work);

  async function reply(message: IncomingMessage, text: string) {
    await deps.api.sendMessage(message.chatId, text, { replyToMessageId: message.messageId });
  }

  async function link(message: IncomingMessage, codeText: string) {
    const code = parseLinkCode(codeText);
    if (!code) return reply(message, codeText ? BAD_CODE_LINE : NO_CODE_LINE);
    const treasuryId = await deps.telegram.redeemCode(code, new Date(deps.now()));
    const treasury = treasuryId ? await deps.treasuries.getById(treasuryId) : null;
    if (!treasury) return reply(message, BAD_CODE_LINE);
    try {
      await deps.telegram.link({
        treasuryId: treasury.id,
        chatId: message.chatId,
        chatTitle: message.chatTitle?.trim() || "Telegram group",
        now: new Date(deps.now()),
      });
    } catch {
      return reply(message, LINK_FAILED_LINE);
    }
    return reply(message, linkedLine(labelOf(treasury)));
  }

  async function question(message: IncomingMessage) {
    const text = stripMention(message.text, deps.bot.username).slice(0, MAX_CHAT_TEXT);
    if (!text) return reply(message, EMPTY_QUESTION_LINE);
    const linked = await deps.telegram.findByChat(message.chatId);
    const treasury = linked ? await deps.treasuries.getById(linked.treasuryId) : null;
    if (!treasury) return reply(message, NOT_LINKED_LINE);

    const admission = deps.limiter.admit(message.chatId);
    if (admission === "busy") return reply(message, BUSY_LINE);
    if (admission === "hourly") return reply(message, HOURLY_LINE);

    background(
      (async () => {
        try {
          await deps.api.sendTyping(message.chatId).catch(() => {});
          const answer = await deps.ask({
            text,
            treasury: { address: treasury.address, network: treasury.network },
            repliedTo: message.replyTo?.fromUserId === deps.bot.id ? message.replyTo.text : undefined,
          });
          await reply(message, answer);
        } catch {
          await reply(message, ANSWER_FAILED_LINE).catch(() => {});
        } finally {
          deps.limiter.finish(message.chatId);
        }
      })(),
    );
  }

  return async function handleMessage(message: IncomingMessage): Promise<void> {
    if (message.chatKind === "channel") return;
    const command = parseCommand(message.text, deps.bot.username);
    if (message.chatKind === "private") {
      // /start with a code lands here too when the member opens the bot's own chat.
      if (command || message.text.trim()) await reply(message, PRIVATE_CHAT_LINE);
      return;
    }
    if (!isGroupChat(message.chatKind)) return;
    if (command) {
      if (command.name === "start" || command.name === "link") await link(message, command.arg);
      return;
    }
    if (isAddressedToBot(message, deps.bot)) await question(message);
  };
}

export type MessageHandler = ReturnType<typeof createMessageHandler>;
