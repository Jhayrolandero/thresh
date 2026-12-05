import { MAX_CHAT_TEXT } from "@/features/agent/domain/chat-history";
import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { treasuryLabel } from "@/features/treasury/domain/treasury-label";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { recordInBackground, type RecordActivity } from "@/features/ops/application/record-activity";

import type { TelegramRepository } from "../data/telegram-repository";
import type { ChatLimiter } from "../domain/chat-limiter";
import {
  ADMIN_CHECK_FAILED_LINE,
  ANSWER_FAILED_LINE,
  BAD_CODE_LINE,
  CHOOSE_TREASURY_LINE,
  alreadyLinkedLine,
  alreadyLinkedManyLine,
  BUSY_LINE,
  EMPTY_QUESTION_LINE,
  HOURLY_LINE,
  LINK_FAILED_LINE,
  NOT_ADMIN_LINE,
  NOT_LINKED_LINE,
  NO_CODE_LINE,
  PRIVATE_CHAT_LINE,
  UNLINKED_TAP_LINE,
  followsManyLine,
  headed,
  linkedLine,
  treasuryHeading,
} from "../domain/copy";
import { parseLinkCode } from "../domain/link-code";
import { ACTION_TTL_MS, PROPOSAL_FOOTER, callbackData, proposalText, treasuryChoiceData } from "../domain/pending-action";
import {
  isAddressedToBot,
  isGroupChat,
  parseCommand,
  stripMention,
  type BotIdentity,
  type IncomingMessage,
  type Sender,
} from "../domain/telegram-message";
import { isTreasuryChoice, type AskThresh, type GroupAnswer, type GroupTreasury } from "./ask-thresh";

/** What the bot needs from Telegram: send and edit messages, show "typing", answer a button tap, ask who is an admin. */
export type TelegramApi = {
  sendMessage(chatId: number, text: string, options?: { replyToMessageId?: number }): Promise<void>;
  /** A message with Save and Cancel buttons (their callback data); the sent message's id. */
  sendWithButtons(chatId: number, text: string, options: { replyToMessageId?: number; save: string; cancel: string }): Promise<number>;
  /** A message with one button per choice (label and callback data); the sent message's id. */
  sendChoices(chatId: number, text: string, options: { replyToMessageId?: number; choices: { label: string; data: string }[] }): Promise<number>;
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
  telegram: Pick<TelegramRepository, "redeemCode" | "link" | "listByChat" | "createAction" | "setActionMessage">;
  treasuries: Pick<TreasuryRepository, "getById">;
  ask: AskThresh;
  /** The treasury whose alert was posted as a Telegram message, among the given ones; absent: a reply to an alert is read by its words only. */
  alerts?: { treasuryOfPost(messageId: number, treasuryIds: readonly string[]): Promise<string | null> };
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

/** The label as the link lines show it. */
const labelOf = (treasury: WatchedTreasury) => treasury.label ?? shortenAddress(treasury.address);

/** Telegram button labels are short. */
const MAX_BUTTON_LABEL = 40;

/** One label per treasury for its button: its name, with the short address added when two would read the same. */
function buttonLabels(treasuries: readonly WatchedTreasury[]): string[] {
  const names = treasuries.map(treasuryLabel);
  return treasuries.map((t, i) => {
    const same = names.filter((name) => name === names[i]).length > 1;
    const text = same ? `${names[i]} (${shortenAddress(t.address)})` : names[i];
    return text.length > MAX_BUTTON_LABEL ? `${text.slice(0, MAX_BUTTON_LABEL - 1)}…` : text;
  });
}

const toGroupTreasury = (t: WatchedTreasury): GroupTreasury => ({ id: t.id, label: treasuryLabel(t), address: t.address, network: t.network });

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

  /** The treasuries a group follows, the one linked first first. */
  async function groupOf(chatId: number): Promise<WatchedTreasury[]> {
    const links = await deps.telegram.listByChat(chatId);
    const found = await Promise.all(links.map((l) => deps.treasuries.getById(l.treasuryId)));
    return found.filter((t): t is WatchedTreasury => t !== null);
  }

  async function link(message: IncomingMessage, codeText: string) {
    const code = parseLinkCode(codeText);
    if (!code) return reply(message, codeText ? BAD_CODE_LINE : NO_CODE_LINE);
    const redeemed = await deps.telegram.redeemCode(code, new Date(deps.now()));
    const treasury = redeemed ? await deps.treasuries.getById(redeemed.treasuryId) : null;
    if (!treasury) {
      // A used code in a group that is already linked (e.g. the "Add to group" start
      // link already redeemed it): say so instead of "that code didn't work".
      const group = await groupOf(message.chatId);
      if (group.length === 0) return reply(message, BAD_CODE_LINE);
      return reply(message, group.length === 1 ? alreadyLinkedLine(labelOf(group[0])) : alreadyLinkedManyLine(group.map(labelOf)));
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
    // Linking one more keeps the group's other treasuries: a group may follow any number.
    const following = (await deps.telegram.listByChat(message.chatId).catch(() => [])).length;
    return reply(message, following > 1 ? followsManyLine(labelOf(treasury), following) : linkedLine(labelOf(treasury)));
  }

  /**
   * A member asked for a change: only an admin may, whatever came of it (a
   * proposal, a rule that was dropped, a refusal). Fails closed: if Telegram
   * can't say who is an admin, nothing is stored or answered.
   */
  async function change(message: IncomingMessage, treasury: WatchedTreasury, answer: GroupAnswer, heading: string | null) {
    const sender = message.from;
    let admin = false;
    try {
      admin = sender ? await deps.api.isAdmin(message.chatId, sender.id) : false;
    } catch {
      return reply(message, ADMIN_CHECK_FAILED_LINE);
    }
    if (!sender || !admin) return reply(message, NOT_ADMIN_LINE);
    if (answer.actions.length === 0) return reply(message, headed(heading, answer.text));
    return propose(message, treasury, sender, answer, heading);
  }

  /** Each proposal is stored, then shown with Save and Cancel; nothing changes until a tap. */
  async function propose(message: IncomingMessage, treasury: WatchedTreasury, sender: Sender, answer: GroupAnswer, heading: string | null) {
    for (const action of answer.actions) {
      const pending = await deps.telegram.createAction({
        treasuryId: treasury.id,
        chatId: message.chatId,
        requestedBy: sender.id,
        action,
        expiresAt: new Date(deps.now() + ACTION_TTL_MS),
      });
      const sent = await deps.api.sendWithButtons(message.chatId, headed(heading, `${proposalText(action)}\n\n${PROPOSAL_FOOTER}`), {
        replyToMessageId: message.messageId,
        save: callbackData(pending.id, "save"),
        cancel: callbackData(pending.id, "cancel"),
      });
      await deps.telegram.setActionMessage(pending.id, sent);
    }
    if (answer.notes.length > 0) await reply(message, headed(heading, answer.notes.join("\n")));
  }

  /**
   * A question to the bot. `only` is the treasury a "Which treasury?" button picked: the same
   * question continues for it (see resume), with no choosing left to do.
   */
  async function question(message: IncomingMessage, only?: string) {
    const text = stripMention(message.text, deps.bot.username).slice(0, MAX_CHAT_TEXT);
    if (!text) return reply(message, EMPTY_QUESTION_LINE);
    const group = await groupOf(message.chatId);
    if (group.length === 0) return reply(message, NOT_LINKED_LINE);
    const scope = only ? group.filter((t) => t.id === only) : group;
    if (scope.length === 0) return reply(message, UNLINKED_TAP_LINE);

    const admission = deps.limiter.admit(message.chatId);
    if (admission === "busy") return reply(message, BUSY_LINE);
    if (admission === "hourly") return reply(message, HOURLY_LINE);

    background(
      (async () => {
        try {
          await deps.api.sendTyping(message.chatId).catch(() => {});
          const botReply = message.replyTo?.fromUserId === deps.bot.id ? message.replyTo : undefined;
          const outcome = await deps.ask({
            text,
            treasuries: scope.map(toGroupTreasury),
            repliedTo: botReply?.text,
            repliedToTreasuryId: await alertTreasury(botReply?.messageId, scope),
          });
          if (isTreasuryChoice(outcome)) return await choose(message, scope, outcome.choose);
          const treasury = scope.length === 1 ? scope[0] : scope.find((t) => t.id === outcome.treasuryId);
          if (!treasury) throw new Error("the answer is for a treasury outside the question");
          // A group with one treasury sees nothing added; with several, every answer names its treasury.
          const heading = group.length > 1 ? treasuryHeading(treasuryLabel(treasury)) : null;
          if (outcome.changeRequested || outcome.actions.length > 0) await change(message, treasury, outcome, heading);
          else await reply(message, headed(heading, outcome.text));
        } catch {
          await reply(message, ANSWER_FAILED_LINE).catch(() => {});
        } finally {
          deps.limiter.finish(message.chatId);
        }
      })(),
    );
  }

  /** The treasury whose alert the member replied to, when they replied to an alert and the group has several treasuries. */
  async function alertTreasury(messageId: number | undefined, scope: readonly WatchedTreasury[]): Promise<string | undefined> {
    if (messageId === undefined || scope.length < 2 || !deps.alerts) return undefined;
    return (await deps.alerts.treasuryOfPost(messageId, scope.map((t) => t.id)).catch(() => null)) ?? undefined;
  }

  /** Thresh could not tell which treasury: one button per likely treasury, the most likely first. The tap continues the question. */
  async function choose(message: IncomingMessage, scope: readonly WatchedTreasury[], ids: readonly string[]) {
    const likely = ids.flatMap((id) => scope.find((t) => t.id === id) ?? []);
    const labels = buttonLabels(likely);
    await deps.api.sendChoices(message.chatId, CHOOSE_TREASURY_LINE, {
      replyToMessageId: message.messageId,
      choices: likely.map((t, i) => ({ label: labels[i], data: treasuryChoiceData(t.id) })),
    });
  }

  async function handleMessage(message: IncomingMessage): Promise<void> {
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
  }

  /** A "Which treasury?" button was tapped: the member's question continues for the picked treasury. */
  async function resume(request: IncomingMessage, treasuryId: string): Promise<void> {
    await question(request, treasuryId);
  }

  return Object.assign(handleMessage, { resume });
}

export type MessageHandler = ReturnType<typeof createMessageHandler>;
