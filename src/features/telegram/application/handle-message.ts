import { MAX_CHAT_TEXT } from "@/features/agent/domain/chat-history";
import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { recordInBackground, type RecordActivity } from "@/features/ops/application/record-activity";

import type { TelegramRepository } from "../data/telegram-repository";
import type { ChatLimiter } from "../domain/chat-limiter";
import {
  ADMIN_CHECK_FAILED_LINE,
  ANSWER_FAILED_LINE,
  BAD_CODE_LINE,
  alreadyLinkedLine,
  BUSY_LINE,
  EMPTY_QUESTION_LINE,
  HOURLY_LINE,
  LINK_FAILED_LINE,
  NOT_ADMIN_LINE,
  NOT_LINKED_LINE,
  NO_CODE_LINE,
  PRIVATE_CHAT_LINE,
  linkedLine,
} from "../domain/copy";
import { parseLinkCode } from "../domain/link-code";
import { ACTION_TTL_MS, PROPOSAL_FOOTER, callbackData, proposalText } from "../domain/pending-action";
import {
  isAddressedToBot,
  isGroupChat,
  parseCommand,
  stripMention,
  type BotIdentity,
  type IncomingMessage,
  type Sender,
} from "../domain/telegram-message";
import type { AskThresh, GroupAnswer } from "./ask-thresh";

/** What the bot needs from Telegram: send and edit messages, show "typing", answer a button tap, ask who is an admin. */
export type TelegramApi = {
  sendMessage(chatId: number, text: string, options?: { replyToMessageId?: number }): Promise<void>;
  /** A message with Save and Cancel buttons (their callback data); the sent message's id. */
  sendWithButtons(chatId: number, text: string, options: { replyToMessageId?: number; save: string; cancel: string }): Promise<number>;
  /** Replaces a bot message's text and takes its buttons away. */
  editMessage(chatId: number, messageId: number, text: string): Promise<void>;
  /** Ends the button's spinner; the text shows to the person who tapped (as a pop-up with alert). */
  answerCallback(callbackId: string, text?: string, options?: { alert?: boolean }): Promise<void>;
  /** Whether the user is the group's creator or one of its administrators. Throws when Telegram can't say. */
  isAdmin(chatId: number, userId: number): Promise<boolean>;
  sendTyping(chatId: number): Promise<void>;
};

export type MessageHandlerDeps = {
  bot: BotIdentity;
  api: TelegramApi;
  telegram: Pick<TelegramRepository, "redeemCode" | "link" | "findByChat" | "createAction" | "setActionMessage">;
  treasuries: Pick<TreasuryRepository, "getById">;
  ask: AskThresh;
  limiter: ChatLimiter;
  now: () => number;
  /** Notes a group link in the activity log (ops feature); absent: nothing is recorded. */
  record?: RecordActivity;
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
    const redeemed = await deps.telegram.redeemCode(code, new Date(deps.now()));
    const treasury = redeemed ? await deps.treasuries.getById(redeemed.treasuryId) : null;
    if (!treasury) {
      // A used code in a group that is already linked (e.g. the "Add to group" start
      // link already redeemed it): say so instead of "that code didn't work".
      const existing = await deps.telegram.findByChat(message.chatId);
      const linkedTo = existing ? await deps.treasuries.getById(existing.treasuryId) : null;
      return reply(message, linkedTo ? alreadyLinkedLine(labelOf(linkedTo)) : BAD_CODE_LINE);
    }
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
    // The wallet that asked for the code on the web, and the Telegram user who sent it to the group.
    recordInBackground(deps.record, { action: "telegram_link", wallet: redeemed?.issuedByWallet ?? null, telegramUserId: message.from?.id ?? null, treasury: { id: treasury.id } });
    return reply(message, linkedLine(labelOf(treasury)));
  }

  /**
   * A member asked for a change: only an admin may, whatever came of it (a
   * proposal, a rule that was dropped, a refusal). Fails closed: if Telegram
   * can't say who is an admin, nothing is stored or answered.
   */
  async function change(message: IncomingMessage, treasury: WatchedTreasury, answer: GroupAnswer) {
    const sender = message.from;
    let admin = false;
    try {
      admin = sender ? await deps.api.isAdmin(message.chatId, sender.id) : false;
    } catch {
      return reply(message, ADMIN_CHECK_FAILED_LINE);
    }
    if (!sender || !admin) return reply(message, NOT_ADMIN_LINE);
    if (answer.actions.length === 0) return reply(message, answer.text);
    return propose(message, treasury, sender, answer);
  }

  /** Each proposal is stored, then shown with Save and Cancel; nothing changes until a tap. */
  async function propose(message: IncomingMessage, treasury: WatchedTreasury, sender: Sender, answer: GroupAnswer) {
    for (const action of answer.actions) {
      const pending = await deps.telegram.createAction({
        treasuryId: treasury.id,
        chatId: message.chatId,
        requestedBy: sender.id,
        action,
        expiresAt: new Date(deps.now() + ACTION_TTL_MS),
      });
      const sent = await deps.api.sendWithButtons(message.chatId, `${proposalText(action)}\n\n${PROPOSAL_FOOTER}`, {
        replyToMessageId: message.messageId,
        save: callbackData(pending.id, "save"),
        cancel: callbackData(pending.id, "cancel"),
      });
      await deps.telegram.setActionMessage(pending.id, sent);
    }
    if (answer.notes.length > 0) await reply(message, answer.notes.join("\n"));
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
          if (answer.changeRequested || answer.actions.length > 0) await change(message, treasury, answer);
          else await reply(message, answer.text);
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
