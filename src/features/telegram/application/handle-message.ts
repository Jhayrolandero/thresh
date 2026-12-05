import { MAX_CHAT_TEXT } from "@/features/agent/domain/chat-history";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { recordInBackground, type RecordActivity } from "@/features/ops/application/record-activity";

import type { TelegramRepository } from "../data/telegram-repository";
import { questionKey, type AnswerJob } from "../domain/answer-job";
import {
  ANSWER_FAILED_LINE,
  BAD_CODE_LINE,
  alreadyLinkedLine,
  alreadyLinkedManyLine,
  EMPTY_QUESTION_LINE,
  HOURLY_LINE,
  LINK_FAILED_LINE,
  NOT_LINKED_LINE,
  NO_CODE_LINE,
  PRIVATE_CHAT_LINE,
  QUEUED_LINE,
  UNLINKED_TAP_LINE,
  followsManyLine,
  linkedLine,
} from "../domain/copy";
import { parseLinkCode } from "../domain/link-code";
import type { TreasuryChoiceRequest } from "../domain/treasury-choice";
import { isAddressedToBot, isGroupChat, parseCommand, stripMention, type BotIdentity, type IncomingMessage } from "../domain/telegram-message";
import { createQuestionAnswerer, type AnswerDeps } from "./answer-question";
import { groupTreasuries } from "./group-treasuries";

export type { TelegramApi } from "../domain/telegram-api";

export type MessageHandlerDeps = AnswerDeps & {
  bot: BotIdentity;
  telegram: AnswerDeps["telegram"] & Pick<TelegramRepository, "redeemCode" | "link">;
  treasuries: AnswerDeps["treasuries"];
  /** Notes a group link in the activity log (ops feature); absent: nothing is recorded. */
  record?: RecordActivity;
  /**
   * Starts answering the chat's current question. The webhook starts a durable workflow run
   * (presentation/webhook-route), which goes on with the chat's queued questions; absent: they are answered
   * in this process (see background). A throw means it could not be started: the question stays taken, and
   * the next update for the chat (Telegram's resend of this one, after the webhook's 5xx) starts it.
   */
  dispatch?: (job: AnswerJob) => Promise<void>;
  /**
   * Where an in-process answer runs (no dispatch). A long answer must not hold up the next update (a /link
   * in another group): the default lets it run on its own.
   */
  background?: (work: Promise<void>) => void;
};

/** The label as the link lines show it. */
const labelOf = (treasury: WatchedTreasury) => treasury.label ?? shortenAddress(treasury.address);

/**
 * One incoming message: link a group (/start or /link with a code), take a question to the bot, or ignore
 * it. Everything here is quick (database reads and a reply at most): a question is admitted (answered one at
 * a time per chat, the others queued in arrival order, 20 an hour, each update once) and the chat's current
 * question is handed to dispatch, which answers it elsewhere. Throws when the database or the start fails
 * before the question is started, so the webhook can answer 5xx and Telegram sends the update again.
 */
export function createMessageHandler(deps: MessageHandlerDeps) {
  const background = deps.background ?? ((work: Promise<void>) => void work);
  const answerer = createQuestionAnswerer(deps);
  const dispatch = deps.dispatch ?? (async (job: AnswerJob) => background(answerer.answer(job)));
  // Only for a message without an update id (none from Telegram has none): unique, so never mistaken for a repeat.
  let localSeq = 0;

  async function reply(message: IncomingMessage, text: string) {
    await deps.api.sendMessage(message.chatId, text, { replyToMessageId: message.messageId });
  }

  const groupOf = (chatId: number) => groupTreasuries(deps.telegram, deps.treasuries, chatId);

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

  /** The question's key: one per Telegram update (a resend has the same one). */
  const keyOf = (message: IncomingMessage) =>
    message.updateId === undefined ? `${message.chatId}:local:${deps.now()}:${++localSeq}` : questionKey(message.chatId, message.updateId, { messageId: message.messageId, now: deps.now() });

  /**
   * Starts the chat's current question if no run has it yet (just admitted, or its start failed or crashed
   * before): the key of what was started, or null. Marking it started is best effort: a resend that finds it
   * unmarked starts it again, which the hook token and the run's claim turn into a no-op.
   */
  async function kick(chatId: number): Promise<string | null> {
    const job = await deps.limiter.unstarted(chatId);
    // A question whose run died mid-answer was just closed: tell its member before the next one starts.
    for (const gone of await deps.limiter.takeLost(chatId).catch(() => [])) await answerer.lost(gone);
    if (!job) return null;
    await dispatch(job);
    await deps.limiter.dispatched(chatId, job.key).catch(() => {});
    return job.key;
  }

  /**
   * A question to the bot. `only` is the treasury a "Which treasury?" button picked: the same
   * question continues for it (see resume), with no choosing left to do.
   */
  async function question(message: IncomingMessage, only?: string, key = keyOf(message)) {
    const text = stripMention(message.text, deps.bot.username).slice(0, MAX_CHAT_TEXT);
    if (!text) return reply(message, EMPTY_QUESTION_LINE);
    const group = await groupOf(message.chatId);
    if (group.length === 0) return reply(message, NOT_LINKED_LINE);
    const scope = only ? group.filter((t) => t.id === only) : group;
    if (scope.length === 0) return reply(message, UNLINKED_TAP_LINE);

    const botReply = message.replyTo?.fromUserId === deps.bot.id ? message.replyTo : undefined;
    const job: AnswerJob = {
      key,
      chatId: message.chatId,
      messageId: message.messageId,
      text,
      ...(message.from ? { from: { id: message.from.id, name: message.from.name, ...(message.from.username ? { username: message.from.username } : {}) } } : {}),
      ...(botReply ? { repliedTo: { messageId: botReply.messageId, text: botReply.text } } : {}),
      ...(only ? { only } : {}),
    };
    const admission = await deps.limiter.admit(job);
    if (admission === "hourly") return reply(message, HOURLY_LINE);
    // Also for a duplicate: Telegram resends an update the webhook could not start, and this starts it now.
    const started = await kick(message.chatId);
    // Waiting behind another question: say so once, briefly. A failed ack must not fail (and resend) the update.
    if (admission === "queued" && started !== key) await reply(message, QUEUED_LINE).catch(() => {});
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

  /**
   * A "Which treasury?" button was tapped: the member's kept question continues for the picked treasury.
   * The tap is already claimed, so a resend could not continue it: on a failure the question is dropped and
   * the member told to ask again, instead of throwing.
   */
  async function resume(choice: TreasuryChoiceRequest, treasuryId: string, updateId?: number): Promise<void> {
    const message: IncomingMessage = {
      chatId: choice.chatId,
      chatKind: "supergroup",
      messageId: choice.messageId,
      // The kept text has no @mention left to strip.
      text: choice.text,
      entities: [],
      // Still the original asker: their admin rights decide whether a change may be proposed.
      from: choice.askedBy === null ? undefined : { id: choice.askedBy, name: "" },
      replyTo: choice.replyTo ? { fromUserId: deps.bot.id, messageId: choice.replyTo.messageId, text: choice.replyTo.text } : undefined,
      // The tap's update: the same tap delivered twice continues the question once.
      ...(updateId === undefined ? {} : { updateId }),
    };
    const key = keyOf(message);
    try {
      await question(message, treasuryId, key);
    } catch {
      await deps.limiter.forget(message.chatId, key).catch(() => {});
      await reply(message, ANSWER_FAILED_LINE).catch(() => {});
    }
  }

  return Object.assign(handleMessage, { resume, answerer });
}

export type MessageHandler = ReturnType<typeof createMessageHandler>;
