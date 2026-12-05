import { randomUUID } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ChatRepository, MAX_LOADED_MESSAGES } from "@/features/agent/data/chat-repository";
import { readTurns } from "@/features/agent/domain/side-chat";
import * as schema from "@/features/treasury/data/db/schema";
import { chatMessages, chatThreads } from "@/features/treasury/data/db/schema";

/** PGlite starts slowly when the machine is busy. */
const HOOK_TIMEOUT_MS = 30_000;
const ALICE = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const BOB = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const VAULT = { address: "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW", network: "mainnet" as const };
const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const answer = (text: string, status: "done" | "failed" = "done") => ({
  text,
  steps: [{ id: "s1", tool: "get_holdings" as const, label: "Reading the balances", status: "done" as const, by: "agent" as const, ms: 400 }],
  outcome: { result: null, agent: "answered" as const, reply: text },
  votes: [],
  durationMs: 2300.4,
  status,
});

describe("ChatRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const chats = new ChatRepository(db);

  /** A thread for the wallet under a fresh client-made id. */
  const open = async (wallet: string, treasury: { address: string; network: "mainnet" | "devnet" }, id: string = randomUUID()) => {
    const thread = await chats.ensureThread(wallet, treasury, id);
    if (!thread) throw new Error("thread refused");
    return thread;
  };

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(chatThreads);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("creates the thread for the client's id, and the same id again finds it", async () => {
    expect(await chats.thread(ALICE, VAULT, T1)).toBeNull();
    const first = await chats.ensureThread(ALICE, VAULT, T1);
    expect(first).toMatchObject({ id: T1, wallet: ALICE, address: VAULT.address, network: "mainnet" });
    expect((await chats.ensureThread(ALICE, VAULT, T1))?.id).toBe(T1);
    expect((await chats.thread(ALICE, VAULT, T1))?.id).toBe(T1);
    expect(await db.select().from(chatThreads)).toHaveLength(1);
  });

  it("the same id sent at once (the client-id conflict) ends up as one thread", async () => {
    const threads = await Promise.all(Array.from({ length: 6 }, () => chats.ensureThread(ALICE, VAULT, T1)));
    expect(new Set(threads.map((t) => t?.id)).size).toBe(1);
    expect(await db.select().from(chatThreads)).toHaveLength(1);
  });

  it("a wallet can have many threads for one treasury (the database no longer limits it to one)", async () => {
    await chats.ensureThread(ALICE, VAULT, T1);
    await chats.ensureThread(ALICE, VAULT, T2);
    await db.insert(chatThreads).values({ wallet: ALICE, address: VAULT.address, network: "mainnet" });
    expect(await db.select().from(chatThreads)).toHaveLength(3);
  });

  it("an id that is somebody else's, or another treasury's, is refused and creates nothing", async () => {
    await chats.ensureThread(ALICE, VAULT, T1);
    expect(await chats.ensureThread(BOB, VAULT, T1)).toBeNull();
    expect(await chats.ensureThread(ALICE, { ...VAULT, network: "devnet" }, T1)).toBeNull();
    expect(await chats.ensureThread(ALICE, { address: BOB, network: "mainnet" }, T1)).toBeNull();
    expect(await chats.thread(BOB, VAULT, T1)).toBeNull();
    expect(await db.select().from(chatThreads)).toHaveLength(1);
    expect((await db.select().from(chatThreads))[0].wallet).toBe(ALICE);
  });

  it("keeps threads apart by wallet, address and network", async () => {
    const mine = await open(ALICE, VAULT);
    const devnet = await open(ALICE, { ...VAULT, network: "devnet" });
    const other = await open(ALICE, { address: BOB, network: "mainnet" });
    const bobs = await open(BOB, VAULT);
    expect(new Set([mine.id, devnet.id, other.id, bobs.id]).size).toBe(4);
    expect((await chats.listThreads(ALICE, VAULT)).map((t) => t.id)).toEqual([mine.id]);
    expect((await chats.listThreads(BOB, VAULT)).map((t) => t.id)).toEqual([bobs.id]);
    expect((await chats.newestThread(ALICE, { address: BOB, network: "mainnet" }))?.id).toBe(other.id);
  });

  it("lists the wallet's threads last used first, each with its first question, up to a limit", async () => {
    const older = await open(ALICE, VAULT);
    const newer = await open(ALICE, VAULT);
    await chats.addUserMessage(ALICE, older.id, "first question of the older");
    await chats.addUserMessage(ALICE, older.id, "second question");
    await chats.addUserMessage(ALICE, newer.id, "first question of the newer");
    await chats.addUserMessage(ALICE, older.id, "a later question moves it up");
    await chats.addUserMessage(BOB, (await open(BOB, VAULT)).id, "bob's");
    const listed = await chats.listThreads(ALICE, VAULT);
    expect(listed.map((t) => [t.id, t.firstQuestion])).toEqual([
      [older.id, "first question of the older"],
      [newer.id, "first question of the newer"],
    ]);
    expect((await chats.newestThread(ALICE, VAULT))?.id).toBe(older.id);
    expect(await chats.listThreads(ALICE, VAULT, 1)).toHaveLength(1);
  });

  it("a thread with no question yet is listed with no first question", async () => {
    const empty = await open(ALICE, VAULT);
    expect(await chats.listThreads(ALICE, VAULT)).toMatchObject([{ id: empty.id, firstQuestion: null }]);
    expect(await chats.newestThread(BOB, VAULT)).toBeNull();
  });

  it("saves the question, then the answer with its steps, outcome and time, and reads them back in order", async () => {
    const thread = await open(ALICE, VAULT);
    const question = await chats.addUserMessage(ALICE, thread.id, "what does it hold?");
    await chats.addAnswer(ALICE, thread.id, question!.id, answer("Three coins."));
    const messages = await chats.messages(ALICE, thread.id);
    expect(messages.map((m) => [m.role, m.text, m.status])).toEqual([
      ["user", "what does it hold?", "done"],
      ["thresh", "Three coins.", "done"],
    ]);
    expect(messages[1]).toMatchObject({ replyTo: question!.id, steps: [{ id: "s1", label: "Reading the balances" }], outcome: { reply: "Three coins." }, votes: [], durationMs: 2300 });
    expect(messages[0]).toMatchObject({ replyTo: null, steps: [], outcome: null, durationMs: null });
  });

  it("a failed answer is saved as failed", async () => {
    const thread = await open(ALICE, VAULT);
    const question = await chats.addUserMessage(ALICE, thread.id, "q");
    await chats.addAnswer(ALICE, thread.id, question!.id, { ...answer(""), outcome: null, status: "failed" });
    expect((await chats.messages(ALICE, thread.id)).at(-1)).toMatchObject({ role: "thresh", status: "failed", outcome: null });
  });

  it("answers land on the question they name, whatever order turns that ran at once finish in", async () => {
    const thread = await open(ALICE, VAULT);
    const a = await chats.addUserMessage(ALICE, thread.id, "question A");
    const b = await chats.addUserMessage(ALICE, thread.id, "question B");
    await chats.addAnswer(ALICE, thread.id, b!.id, answer("answer to B"));
    await chats.addAnswer(ALICE, thread.id, a!.id, answer("answer to A"));
    const turns = readTurns(await chats.messages(ALICE, thread.id));
    expect(turns.map((t) => [t.text, t.answer])).toEqual([
      ["question A", "answer to A"],
      ["question B", "answer to B"],
    ]);
  });

  it("a question takes one answer: a second is refused and the first stays", async () => {
    const thread = await open(ALICE, VAULT);
    const question = await chats.addUserMessage(ALICE, thread.id, "q");
    expect(await chats.addAnswer(ALICE, thread.id, question!.id, answer("First."))).not.toBeNull();
    expect(await chats.addAnswer(ALICE, thread.id, question!.id, answer("Second."))).toBeNull();
    expect((await chats.messages(ALICE, thread.id)).map((m) => m.text)).toEqual(["q", "First."]);
  });

  it("an answer must reply to a user message of its own thread", async () => {
    const thread = await open(ALICE, VAULT);
    const elsewhere = await open(ALICE, { ...VAULT, network: "devnet" });
    const question = await chats.addUserMessage(ALICE, thread.id, "q");
    const reply = await chats.addAnswer(ALICE, thread.id, question!.id, answer("A."));
    expect(await chats.addAnswer(ALICE, elsewhere.id, question!.id, answer("wrong thread"))).toBeNull();
    expect(await chats.addAnswer(ALICE, thread.id, reply!.id, answer("replying to an answer"))).toBeNull();
    expect(await chats.addAnswer(ALICE, thread.id, "00000000-0000-4000-8000-000000000000", answer("replying to nothing"))).toBeNull();
    expect(await chats.messages(ALICE, elsewhere.id)).toEqual([]);
    expect(await chats.messages(ALICE, thread.id)).toHaveLength(2);
  });

  it("a wallet reads and writes only its own threads", async () => {
    const thread = await open(ALICE, VAULT);
    const question = await chats.addUserMessage(ALICE, thread.id, "private question");
    expect(await chats.messages(BOB, thread.id)).toEqual([]);
    expect(await chats.addUserMessage(BOB, thread.id, "hello")).toBeNull();
    expect(await chats.addAnswer(BOB, thread.id, question!.id, answer("hi"))).toBeNull();
    expect(await chats.removeEarlierTry(BOB, thread.id, question!.id)).toBe(false);
    expect(await db.select().from(chatMessages)).toHaveLength(1);
    expect(await chats.messages(ALICE, thread.id)).toHaveLength(1);
  });

  it("returns only the newest messages when a thread is long", async () => {
    const thread = await open(ALICE, VAULT);
    await db.insert(chatMessages).values(
      Array.from({ length: MAX_LOADED_MESSAGES + 5 }, (_, i) => ({ threadId: thread.id, role: "user" as const, text: `q${i}`, createdAt: new Date(Date.UTC(2026, 11, 5, 10, 0, i)) })),
    );
    const messages = await chats.messages(ALICE, thread.id);
    expect(messages).toHaveLength(MAX_LOADED_MESSAGES);
    expect(messages[0].text).toBe("q5");
    expect(messages.at(-1)?.text).toBe(`q${MAX_LOADED_MESSAGES + 4}`);
  });

  it("an answer saved in the same instant as its question still reads after it", async () => {
    const thread = await open(ALICE, VAULT);
    const same = new Date(Date.UTC(2026, 11, 5, 10));
    await db.insert(chatMessages).values([
      { threadId: thread.id, role: "thresh", text: "answer", createdAt: same },
      { threadId: thread.id, role: "user", text: "question", createdAt: same },
    ]);
    expect((await chats.messages(ALICE, thread.id)).map((m) => m.role)).toEqual(["user", "thresh"]);
  });

  describe("removeEarlierTry (Retry)", () => {
    it("removes the earlier question that was never answered", async () => {
      const thread = await open(ALICE, VAULT);
      const old = await chats.addUserMessage(ALICE, thread.id, "q");
      const again = await chats.addUserMessage(ALICE, thread.id, "q");
      expect(await chats.removeEarlierTry(ALICE, thread.id, old!.id)).toBe(true);
      expect((await chats.messages(ALICE, thread.id)).map((m) => m.id)).toEqual([again!.id]);
    });

    it("removes a failed answer with its question", async () => {
      const thread = await open(ALICE, VAULT);
      const earlier = await chats.addUserMessage(ALICE, thread.id, "earlier");
      await chats.addAnswer(ALICE, thread.id, earlier!.id, answer("Fine."));
      const old = await chats.addUserMessage(ALICE, thread.id, "q");
      await chats.addAnswer(ALICE, thread.id, old!.id, { ...answer(""), status: "failed" });
      await chats.addUserMessage(ALICE, thread.id, "q");
      expect(await chats.removeEarlierTry(ALICE, thread.id, old!.id)).toBe(true);
      expect((await chats.messages(ALICE, thread.id)).map((m) => m.text)).toEqual(["earlier", "Fine.", "q"]);
      expect(await db.select().from(chatMessages).where(eq(chatMessages.replyTo, old!.id))).toEqual([]);
    });

    it("never removes a question that has a done answer, even one saved a moment ago", async () => {
      const thread = await open(ALICE, VAULT);
      const old = await chats.addUserMessage(ALICE, thread.id, "q");
      await chats.addAnswer(ALICE, thread.id, old!.id, answer("Fine."));
      expect(await chats.removeEarlierTry(ALICE, thread.id, old!.id)).toBe(false);
      expect(await chats.messages(ALICE, thread.id)).toHaveLength(2);
    });

    it("only removes a user message of the wallet's own thread", async () => {
      const thread = await open(ALICE, VAULT);
      const elsewhere = await open(ALICE, { ...VAULT, network: "devnet" });
      const old = await chats.addUserMessage(ALICE, thread.id, "q");
      const reply = await chats.addAnswer(ALICE, thread.id, old!.id, { ...answer(""), status: "failed" });
      expect(await chats.removeEarlierTry(BOB, thread.id, old!.id)).toBe(false);
      expect(await chats.removeEarlierTry(ALICE, elsewhere.id, old!.id)).toBe(false);
      expect(await chats.removeEarlierTry(ALICE, thread.id, reply!.id)).toBe(false);
      expect(await chats.messages(ALICE, thread.id)).toHaveLength(2);
    });
  });


  describe("removeReplaced (Regenerate)", () => {
    const exchange = async (thread: string, text: string, status: "done" | "failed" | null, replaces: string | null = null) => {
      const question = await chats.addUserMessage(ALICE, thread, text, replaces);
      if (status) await chats.addAnswer(ALICE, thread, question!.id, { ...answer(text), status });
      return question!;
    };

    it("saves the link on the new question, and reads hide the question it replaces", async () => {
      const thread = await open(ALICE, VAULT);
      const old = await exchange(thread.id, "old", "done");
      const next = await exchange(thread.id, "new", null, old.id);
      expect(next.replacesQuestionId).toBe(old.id);
      expect(old.replacesQuestionId).toBeNull();
      const turns = readTurns(await chats.messages(ALICE, thread.id));
      expect(turns.map((t) => [t.id, t.replaces])).toEqual([[next.id, old.id]]);
    });

    it("the database refuses a link to a message that does not exist", async () => {
      const thread = await open(ALICE, VAULT);
      await expect(chats.addUserMessage(ALICE, thread.id, "new", "00000000-0000-4000-8000-000000000000")).rejects.toThrow();
    });

    it("removes the old question with its answer once the new question has a done answer; the link is cleared with it", async () => {
      const thread = await open(ALICE, VAULT);
      const old = await exchange(thread.id, "old", "done");
      const next = await exchange(thread.id, "new", "done", old.id);
      expect(await chats.removeReplaced(ALICE, thread.id, old.id, next.id)).toBe(true);
      expect((await chats.messages(ALICE, thread.id)).map((m) => [m.text, m.replacesQuestionId])).toEqual([["new", null], ["new", null]]);
      expect(await db.select().from(chatMessages).where(eq(chatMessages.replyTo, old.id))).toEqual([]);
    });

    it("removes nothing while the new question has no done answer, so a failure leaves both saved", async () => {
      const thread = await open(ALICE, VAULT);
      const old = await exchange(thread.id, "old", "done");
      const unanswered = await exchange(thread.id, "new", null, old.id);
      expect(await chats.removeReplaced(ALICE, thread.id, old.id, unanswered.id)).toBe(false);
      const failed = await exchange(thread.id, "new again", "failed", old.id);
      expect(await chats.removeReplaced(ALICE, thread.id, old.id, failed.id)).toBe(false);
      expect(await db.select().from(chatMessages)).toHaveLength(5);
    });

    it("only removes a question whose previous answer is a done one", async () => {
      const thread = await open(ALICE, VAULT);
      const lost = await exchange(thread.id, "lost", null);
      const failed = await exchange(thread.id, "failed", "failed");
      const next = await exchange(thread.id, "new", "done", lost.id);
      expect(await chats.removeReplaced(ALICE, thread.id, lost.id, next.id)).toBe(false);
      const next2 = await exchange(thread.id, "new2", "done", failed.id);
      expect(await chats.removeReplaced(ALICE, thread.id, failed.id, next2.id)).toBe(false);
      expect(await db.select().from(chatMessages)).toHaveLength(7);
    });

    it("only removes the question the new question's link names", async () => {
      const thread = await open(ALICE, VAULT);
      const old = await exchange(thread.id, "old", "done");
      const other = await exchange(thread.id, "other", "done");
      const next = await exchange(thread.id, "new", "done", old.id);
      expect(await chats.removeReplaced(ALICE, thread.id, other.id, next.id)).toBe(false);
      const unlinked = await exchange(thread.id, "unlinked", "done");
      expect(await chats.removeReplaced(ALICE, thread.id, old.id, unlinked.id)).toBe(false);
      expect(await db.select().from(chatMessages)).toHaveLength(8);
    });

    it("never removes the new question itself, another wallet's, another thread's, or an answer", async () => {
      const thread = await open(ALICE, VAULT);
      const elsewhere = await open(ALICE, { ...VAULT, network: "devnet" });
      const old = await exchange(thread.id, "old", "done");
      const next = await exchange(thread.id, "new", "done", old.id);
      expect(await chats.removeReplaced(ALICE, thread.id, next.id, next.id)).toBe(false);
      expect(await chats.removeReplaced(BOB, thread.id, old.id, next.id)).toBe(false);
      expect(await chats.removeReplaced(ALICE, elsewhere.id, old.id, next.id)).toBe(false);
      const oldAnswer = (await db.select().from(chatMessages).where(eq(chatMessages.replyTo, old.id)))[0];
      expect(await chats.removeReplaced(ALICE, thread.id, oldAnswer.id, next.id)).toBe(false);
      expect(await db.select().from(chatMessages)).toHaveLength(4);
    });
  });

  it("deleting a thread deletes its messages", async () => {
    const thread = await open(ALICE, VAULT);
    await chats.addUserMessage(ALICE, thread.id, "q");
    await db.delete(chatThreads).where(eq(chatThreads.id, thread.id));
    expect(await db.select().from(chatMessages)).toEqual([]);
  });
});
