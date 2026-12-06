import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "@/features/treasury/data/db/schema";
import { telegramAnswerProgress, telegramChatTurns, telegramQuestions, treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { interpretCompile } from "@/features/rules/application/compile-rule";
import type { GroupAnswer } from "@/features/telegram/application/ask-thresh";
import type { TelegramApi } from "@/features/telegram/application/handle-message";
import type { IncomingCallback, IncomingMessage, Sender } from "@/features/telegram/domain/telegram-message";
import type { UrlButton } from "@/features/telegram/domain/vote-buttons";

export const WALLET = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
export const BOT = { id: 777, username: "thresh_treasury_bot" };
/** PGlite starts slowly when the machine is busy. */
export const HOOK_TIMEOUT_MS = 30_000;
export const T0 = new Date("2026-12-04T10:00:00Z").getTime();

/** Real repositories on in-process Postgres with the real migration files. */
export function testDatabase() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  return {
    db,
    treasuries: new TreasuryRepository(db),
    telegram: new TelegramRepository(db),
    rules: new RuleRepository(db),
    migrate: () => migrate(db, { migrationsFolder: "drizzle" }),
    reset: async () => {
      await db.delete(treasuries);
      await db.delete(telegramQuestions);
      await db.delete(telegramChatTurns);
      await db.delete(telegramAnswerProgress);
    },
    close: () => client.close(),
  };
}

export type Sent = { chatId: number; text: string; replyToMessageId?: number };

/** What Thresh says when it proposes nothing. */
export const says = (text: string): GroupAnswer => ({ text, actions: [], notes: [], changeRequested: false });

/** "keep at least 30% in stablecoins", compiled the way the agent's compile_rule does (no model). */
export function stableRuleAction(): Extract<ProposedAction, { kind: "add_rule" }> {
  const text = "keep at least 30% in stablecoins";
  const result = interpretCompile(
    { outcome: "rule", text, mode: "all", terms: [{ type: "metric", signal: "stable_share", op: ">=", threshold: 30 }] } as never,
    { sourceText: text, heldCoins: null, swapTo: null },
  );
  if (result.status !== "compiled") throw new Error("fixture rule did not compile");
  return { kind: "add_rule", text: result.text, check: result.check, preview: result.preview, note: result.note };
}

export const proposes = (...actions: ProposedAction[]): GroupAnswer => ({ text: "Here you go.", actions, notes: [], changeRequested: true });

export const ADMIN: Sender = { id: 501, username: "maya", name: "Maya" };
export const OTHER_ADMIN: Sender = { id: 502, name: "Noor Ali" };
export const MEMBER: Sender = { id: 600, username: "sam", name: "Sam" };

export type SentWithButtons = { chatId: number; messageId: number; text: string; replyToMessageId?: number; save: string; cancel: string };
export type SentChoices = { chatId: number; messageId: number; text: string; replyToMessageId?: number; choices: { label: string; data: string }[] };
export type Answered = { callbackId: string; text?: string; alert?: boolean };

/** A Telegram API that records what the bot sent, edited and answered. Admins: ADMIN and OTHER_ADMIN, unless a test changes the set. */
export function fakeApi() {
  const sent: Sent[] = [];
  const typing: number[] = [];
  const buttons: SentWithButtons[] = [];
  const choices: SentChoices[] = [];
  const choiceEdits: { chatId: number; messageId: number; text: string; choices: { label: string; data: string }[] }[] = [];
  const edits: { chatId: number; messageId: number; text: string; buttons?: readonly UrlButton[] }[] = [];
  const answers: Answered[] = [];
  const placeholders: { chatId: number; messageId: number; text: string; replyToMessageId: number }[] = [];
  const deleted: { chatId: number; messageId: number }[] = [];
  const state = { admins: new Set([ADMIN.id, OTHER_ADMIN.id]), adminCheckFails: false, deleteFails: false, nextMessageId: 900 };
  const api: TelegramApi = {
    async sendMessage(chatId, text, options) {
      sent.push({ chatId, text, replyToMessageId: options?.replyToMessageId });
    },
    async sendWithButtons(chatId, text, options) {
      const messageId = state.nextMessageId++;
      buttons.push({ chatId, messageId, text, replyToMessageId: options.replyToMessageId, save: options.save, cancel: options.cancel });
      return messageId;
    },
    async sendChoices(chatId, text, options) {
      const messageId = state.nextMessageId++;
      choices.push({ chatId, messageId, text, replyToMessageId: options.replyToMessageId, choices: options.choices });
      return messageId;
    },
    async editChoices(chatId, messageId, text, buttons) {
      choiceEdits.push({ chatId, messageId, text, choices: buttons });
    },
    async editMessage(chatId, messageId, text, buttons) {
      edits.push({ chatId, messageId, text, ...(buttons && buttons.length > 0 ? { buttons } : {}) });
    },
    async answerCallback(callbackId, text, options) {
      answers.push({ callbackId, text, alert: options?.alert });
    },
    async isAdmin(_chatId, userId) {
      if (state.adminCheckFails) throw new Error("Bad Request: not enough rights (secret detail)");
      return state.admins.has(userId);
    },
    async sendTyping(chatId) {
      typing.push(chatId);
    },
    async sendPlaceholder(chatId, text, replyToMessageId) {
      const messageId = state.nextMessageId++;
      placeholders.push({ chatId, messageId, text, replyToMessageId });
      return messageId;
    },
    async deleteMessage(chatId, messageId) {
      if (state.deleteFails) throw new Error("Bad Request: message can't be deleted");
      deleted.push({ chatId, messageId });
    },
  };
  return Object.assign(api, { sent, typing, buttons, choices, choiceEdits, edits, answers, placeholders, deleted, state });
}

export const tap = (data: string, from: Sender = ADMIN, over: Partial<IncomingCallback> = {}): IncomingCallback => ({
  id: `cb-${data}-${from.id}`,
  chatId: -1003141592653,
  messageId: 900,
  data,
  from,
  ...over,
});

export const groupMessage = (over: Partial<IncomingMessage>): IncomingMessage => ({
  chatId: -1003141592653,
  chatKind: "supergroup",
  chatTitle: "Studio team",
  messageId: 42,
  text: "hello",
  entities: [],
  from: ADMIN,
  ...over,
});

/** "@thresh_treasury_bot <question>" as Telegram delivers it. */
export const mention = (question: string, over: Partial<IncomingMessage> = {}): IncomingMessage =>
  groupMessage({ text: `@${BOT.username} ${question}`, entities: [{ type: "mention", offset: 0, length: BOT.username.length + 1 }], ...over });
