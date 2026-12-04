import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "@/features/treasury/data/db/schema";
import { treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import type { TelegramApi } from "@/features/telegram/application/handle-message";
import type { IncomingMessage } from "@/features/telegram/domain/telegram-message";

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
    treasuries: new TreasuryRepository(db),
    telegram: new TelegramRepository(db),
    migrate: () => migrate(db, { migrationsFolder: "drizzle" }),
    reset: async () => {
      await db.delete(treasuries);
    },
    close: () => client.close(),
  };
}

export type Sent = { chatId: number; text: string; replyToMessageId?: number };

/** A Telegram API that records what the bot sent. */
export function fakeApi(): TelegramApi & { sent: Sent[]; typing: number[] } {
  const sent: Sent[] = [];
  const typing: number[] = [];
  return {
    sent,
    typing,
    async sendMessage(chatId, text, options) {
      sent.push({ chatId, text, replyToMessageId: options?.replyToMessageId });
    },
    async sendTyping(chatId) {
      typing.push(chatId);
    },
  };
}

export const groupMessage = (over: Partial<IncomingMessage>): IncomingMessage => ({
  chatId: -1003141592653,
  chatKind: "supergroup",
  chatTitle: "Studio team",
  messageId: 42,
  text: "hello",
  entities: [],
  ...over,
});

/** "@thresh_treasury_bot <question>" as Telegram delivers it. */
export const mention = (question: string, over: Partial<IncomingMessage> = {}): IncomingMessage =>
  groupMessage({ text: `@${BOT.username} ${question}`, entities: [{ type: "mention", offset: 0, length: BOT.username.length + 1 }], ...over });
