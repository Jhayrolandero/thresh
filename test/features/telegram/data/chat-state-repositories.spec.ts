import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as schema from "@/features/treasury/data/db/schema";
import { telegramAnswerProgress, telegramChatTurns, telegramQuestions } from "@/features/treasury/data/db/schema";
import { ChatQuestionRepository, QUESTION_KEEP_MS, RECOVER_AFTER_MS } from "@/features/telegram/data/chat-question-repository";
import { ChatTurnRepository } from "@/features/telegram/data/chat-turn-repository";
import { PROGRESS_KEEP_MS, ProgressRepository } from "@/features/telegram/data/progress-repository";
import { MAX_QUESTIONS_PER_HOUR, QUESTION_LEASE_MS } from "@/features/telegram/domain/chat-limiter";
import { MAX_CHAT_TEXT } from "@/features/agent/domain/chat-history";
import { MEMORY_TTL_MS, MEMORY_TURNS } from "@/features/telegram/domain/chat-memory";

import { chatLimiterContract, question } from "../domain/chat-limiter-contract";

/** PGlite starts slowly when the machine is busy. */
const HOOK_TIMEOUT_MS = 30_000;
const T0 = new Date("2026-12-05T10:00:00Z").getTime();
/** A supergroup id: far past 32 bits and negative. */
const CHAT = -1003141592653;
const OTHER = -1009999999999;

describe("the bot's shared state in Neon (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  let clock = T0;
  const now = () => clock;

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    clock = T0;
    await db.delete(telegramQuestions);
    await db.delete(telegramChatTurns);
    await db.delete(telegramAnswerProgress);
  });
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  describe("ChatQuestionRepository: the per-chat guard and queue", () => {
    describe("the limiter contract", () => {
      chatLimiterContract((n, perHour) => new ChatQuestionRepository(db, n, { perHour: perHour ?? MAX_QUESTIONS_PER_HOUR, leaseMs: QUESTION_LEASE_MS }), async () => {
        await db.delete(telegramQuestions);
      });
    });

    const guard = () => new ChatQuestionRepository(db, now);

    it("three questions racing for an idle chat: exactly one runs now, the others queue", async () => {
      const results = await Promise.all([1, 2, 3].map((n) => guard().admit(question(CHAT, n))));
      expect(results.filter((r) => r === "ok")).toHaveLength(1);
      expect(results.filter((r) => r === "queued")).toHaveLength(2);
    });

    it("keeps the question's text only until it is answered", async () => {
      const g = guard();
      await g.admit(question(CHAT, 1));
      expect((await db.select().from(telegramQuestions))[0].job).toEqual(question(CHAT, 1));
      await g.finishAndTakeNext(CHAT, question(CHAT, 1).key);
      expect((await db.select().from(telegramQuestions))[0].job).toBeNull();
    });

    it("keeps finished rows two days for dedup, then sweeps them", async () => {
      const g = guard();
      await g.admit(question(CHAT, 1));
      await g.finishAndTakeNext(CHAT, question(CHAT, 1).key);
      clock = T0 + QUESTION_KEEP_MS + 1;
      await g.admit(question(CHAT, 2));
      expect((await db.select().from(telegramQuestions)).map((r) => r.questionKey)).toEqual([question(CHAT, 2).key]);
    });

    it("lists the chats with a question unfinished for 30 s or more (the cron backstop)", async () => {
      const g = guard();
      await g.admit(question(CHAT, 1));
      await g.admit(question(OTHER, 1));
      await g.finishAndTakeNext(OTHER, question(OTHER, 1).key);
      expect(await g.chatsToRecover()).toEqual([]);
      clock = T0 + RECOVER_AFTER_MS + 1;
      expect(await g.chatsToRecover()).toEqual([CHAT]);
    });
  });

  describe("ChatTurnRepository: the chat memory", () => {
    it("recalls a chat's exchanges oldest first, question before answer, and other chats apart", async () => {
      const memory = new ChatTurnRepository(db, now);
      await memory.remember(CHAT, { question: "suggest a rule", answer: "Keep SOL under 50%." });
      clock += 1000;
      await memory.remember(CHAT, { question: "anything", answer: "Done." });
      await memory.remember(OTHER, { question: "other chat", answer: "ok" });
      expect(await memory.recall(CHAT)).toEqual([
        { role: "user", text: "suggest a rule" },
        { role: "assistant", text: "Keep SOL under 50%." },
        { role: "user", text: "anything" },
        { role: "assistant", text: "Done." },
      ]);
      expect(await memory.recall(OTHER)).toHaveLength(2);
    });

    it("keeps the last 10 turns per chat, and the store holds no more than that", async () => {
      const memory = new ChatTurnRepository(db, now);
      for (let i = 1; i <= 8; i += 1) await memory.remember(CHAT, { question: `q${i}`, answer: `a${i}` });
      const turns = await memory.recall(CHAT);
      expect(turns).toHaveLength(MEMORY_TURNS);
      expect(turns[0]).toEqual({ role: "user", text: "q4" });
      expect(turns.at(-1)).toEqual({ role: "assistant", text: "a8" });
      expect(await db.select().from(telegramChatTurns)).toHaveLength(MEMORY_TURNS);
    });

    it("forgets turns older than 24 hours, and drops them from the table on the next write", async () => {
      const memory = new ChatTurnRepository(db, now);
      await memory.remember(CHAT, { question: "old", answer: "old answer" });
      clock += MEMORY_TTL_MS;
      expect(await memory.recall(CHAT)).toEqual([]);
      await memory.remember(OTHER, { question: "new", answer: "new answer" });
      expect((await db.select().from(telegramChatTurns)).map((r) => r.text)).toEqual(["new", "new answer"]);
    });

    it("cuts a long turn to the chat-text limit", async () => {
      const memory = new ChatTurnRepository(db, now);
      await memory.remember(CHAT, { question: "x".repeat(MAX_CHAT_TEXT + 50), answer: "ok" });
      expect((await memory.recall(CHAT))[0].text).toHaveLength(MAX_CHAT_TEXT);
    });
  });

  describe("ProgressRepository: the progress message's state between steps", () => {
    const TARGET = { chatId: CHAT, messageId: 42 };

    it("claims once: a second claim (a retried or concurrent start) gets false and changes nothing", async () => {
      const store = new ProgressRepository(db, now);
      expect(await store.claim(TARGET, { placeholderId: null, lastText: "Thresh is on it…", lastEditAt: T0 })).toBe(true);
      expect(await new ProgressRepository(db, now).claim(TARGET, { placeholderId: 1, lastText: "other", lastEditAt: T0 + 5 })).toBe(false);
      expect(await store.get(TARGET)).toEqual({ placeholderId: null, lastText: "Thresh is on it…", lastEditAt: T0 });
    });

    it("updates only the fields given, and another instance reads them back", async () => {
      const store = new ProgressRepository(db, now);
      await store.claim(TARGET, { placeholderId: null, lastText: "Thresh is on it…", lastEditAt: T0 });
      await store.update(TARGET, { placeholderId: 900 });
      await store.update(TARGET, { lastText: "Reading coin prices…", lastEditAt: T0 + 2000 });
      await store.update(TARGET, { cleared: "deleted", delivered: true });
      expect(await new ProgressRepository(db, now).get(TARGET)).toEqual({ placeholderId: 900, lastText: "Reading coin prices…", lastEditAt: T0 + 2000, cleared: "deleted", delivered: true });
      expect(await store.get({ chatId: CHAT, messageId: 43 })).toBeUndefined();
    });

    it("sweeps rows older than two days when a new question claims", async () => {
      const store = new ProgressRepository(db, () => Date.now() + PROGRESS_KEEP_MS + 60_000);
      await db.insert(telegramAnswerProgress).values({ chatId: CHAT, messageId: 1, lastText: "x", lastEditAt: new Date(T0) });
      await store.claim(TARGET, { placeholderId: null, lastText: "y", lastEditAt: T0 });
      expect((await db.select().from(telegramAnswerProgress)).map((r) => r.messageId)).toEqual([42]);
    });
  });
});
