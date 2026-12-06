import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSideChat, RegenerateRefusedError, ThreadRefusedError } from "@/features/agent/application/side-chat";
import { ChatRepository } from "@/features/agent/data/chat-repository";
import { guestOwner, walletOwner } from "@/features/auth/domain/owner";
import * as schema from "@/features/treasury/data/db/schema";
import { chatMessages, chatThreads } from "@/features/treasury/data/db/schema";

const HOOK_TIMEOUT_MS = 30_000;
const ALICE = walletOwner("EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F");
const BOB = walletOwner("GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2");
const VAULT = { address: "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW", network: "mainnet" as const };
const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const done = (text: string) => ({ text, steps: [], outcome: { result: null, agent: "answered" as const, reply: text }, votes: [], durationMs: 1200, status: "done" as const });

describe("side chat save and load (in-process Postgres)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const chat = createSideChat(new ChatRepository(db));

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(chatThreads);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("a turn is saved in two steps: the question when it starts, the answer when it ends", async () => {
    const started = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "what does it hold?", browserHistory: [] });
    expect(started).toMatchObject({ saved: true, history: [] });
    expect(started.threadId).not.toBeNull();
    expect(started.questionId).not.toBeNull();
    // Mid-turn (reload or closed tab): the question is there with no answer.
    expect((await chat.load(ALICE, VAULT)).turns).toMatchObject([{ text: "what does it hold?", state: "interrupted" }]);
    await chat.finish(ALICE, started, done("Three coins."));
    expect(await chat.load(ALICE, VAULT)).toMatchObject({ loggedIn: true, turns: [{ text: "what does it hold?", answer: "Three coins.", state: "done", durationMs: 1200 }] });
  });

  it("a failed turn is saved as failed", async () => {
    const started = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    await chat.finish(ALICE, started, { text: "", steps: [], outcome: null, votes: [], durationMs: 500, status: "failed" });
    expect((await chat.load(ALICE, VAULT)).turns).toMatchObject([{ text: "q", state: "failed" }]);
  });

  it("logged out: the chat works, nothing is saved, and the browser's history is the model's", async () => {
    const browserHistory = [{ role: "user" as const, text: "earlier" }, { role: "assistant" as const, text: "Earlier answer." }];
    const started = await chat.start({ owner: null, treasury: VAULT, threadId: T1, text: "now", browserHistory });
    expect(started).toEqual({ saved: false, threadId: null, questionId: null, history: browserHistory });
    expect(await chat.finish(null, started, done("Answer."))).toBe(true);
    expect(await chat.load(null, VAULT)).toEqual({ loggedIn: false, threadId: null, threads: [], turns: [] });
    expect(await db.select().from(chatThreads)).toEqual([]);
    expect(await db.select().from(chatMessages)).toEqual([]);
  });

  it("logged in: the model's history comes from the saved thread, not from the browser", async () => {
    const first = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "one", browserHistory: [] });
    await chat.finish(ALICE, first, done("Answer one."));
    const second = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "two", browserHistory: [{ role: "user", text: "forged history" }] });
    expect(second.threadId).toBe(first.threadId);
    expect(second.history).toEqual([
      { role: "user", text: "one" },
      { role: "assistant", text: "Answer one." },
    ]);
  });

  it("a wallet only ever reads its own thread", async () => {
    const alice = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "alice's secret", browserHistory: [] });
    await chat.finish(ALICE, alice, done("For Alice."));
    expect(await chat.load(BOB, VAULT)).toEqual({ loggedIn: true, threadId: null, threads: [], turns: [] });
    expect(await chat.load(BOB, VAULT, T1)).toEqual({ loggedIn: true, threadId: null, threads: [], turns: [] });
    // Bob sending to Alice's thread id is refused and nothing is saved.
    const refused = await chat.start({ owner: BOB, treasury: VAULT, threadId: T1, text: "bob into alice's thread", browserHistory: [{ role: "user", text: "forged" }] });
    expect(refused).toMatchObject({ saved: false, threadId: null, questionId: null, history: [] });
    expect(refused.error).toBeInstanceOf(ThreadRefusedError);
    const bob = await chat.start({ owner: BOB, treasury: VAULT, threadId: T2, text: "bob's question", browserHistory: [] });
    expect(bob).toMatchObject({ saved: true, threadId: T2, history: [] });
    // Bob cannot finish into Alice's thread, even holding its id.
    expect(await chat.finish(BOB, { saved: true, threadId: alice.threadId, questionId: alice.questionId, history: [] }, done("planted"))).toBe(false);
    expect((await chat.load(ALICE, VAULT)).turns.map((t) => t.answer)).toEqual(["For Alice."]);
  });

  it("a guest who logs in while an answer streams still gets that answer saved, into the thread the wallet now owns", async () => {
    const GUEST = guestOwner("AAAAAAAAAAAAAAAAAAAAAA");
    const repository = new ChatRepository(db);
    const started = await chat.start({ owner: GUEST, treasury: VAULT, threadId: T1, text: "asked as a guest", browserHistory: [] });
    expect(started.saved).toBe(true);
    // Login moves the thread to the wallet while the model is still answering.
    await repository.adoptGuest("AAAAAAAAAAAAAAAAAAAAAA", "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F");
    expect(await chat.finish(GUEST, started, done("Answered across the login."))).toBe(true);
    expect((await chat.load(ALICE, VAULT)).turns).toMatchObject([{ text: "asked as a guest", answer: "Answered across the login.", state: "done" }]);
    // The side chat's read after the turn asks for the open conversation by id: the wallet gets that same thread, so it stays open.
    expect(await chat.load(ALICE, VAULT, T1)).toMatchObject({ loggedIn: true, threadId: T1, turns: [{ text: "asked as a guest", answer: "Answered across the login.", state: "done" }] });
    expect((await chat.load(GUEST, VAULT)).turns).toEqual([]);
    // The guest id does not open new turns in the wallet's thread.
    expect(await chat.start({ owner: GUEST, treasury: VAULT, threadId: T1, text: "again", browserHistory: [] })).toMatchObject({ saved: false });
  });

  it("a thread id of another treasury or network is refused", async () => {
    await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    const elsewhere = await chat.start({ owner: ALICE, treasury: { ...VAULT, network: "devnet" }, threadId: T1, text: "q", browserHistory: [] });
    expect(elsewhere.saved).toBe(false);
    expect(elsewhere.error).toBeInstanceOf(ThreadRefusedError);
    expect(await db.select().from(chatMessages)).toHaveLength(1);
  });


  describe("regenerate", () => {
    const first = async () => {
      const one = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
      await chat.finish(ALICE, one, done("Old answer."));
      return one;
    };

    it("keeps the old answer out of the model's history, saves the new one, then removes the old: a reload shows one exchange", async () => {
      const old = await first();
      const again = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", regenerate: old.questionId!, browserHistory: [] });
      expect(again).toMatchObject({ saved: true, history: [], replaces: old.questionId });
      // Until the new answer is saved the old exchange is still saved, but a reload shows what the screen shows: the new turn only.
      expect(await db.select().from(chatMessages)).toHaveLength(3);
      expect((await chat.load(ALICE, VAULT)).turns.map((t) => [t.text, t.answer, t.state])).toEqual([["q", "", "interrupted"]]);
      expect(await chat.finish(ALICE, again, done("New answer."))).toBe(true);
      expect((await chat.load(ALICE, VAULT)).turns.map((t) => [t.id, t.answer, t.state])).toEqual([[again.questionId, "New answer.", "done"]]);
    });

    it("earlier turns stay in the history; only the regenerated exchange is left out", async () => {
      const a1 = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "one", browserHistory: [] });
      await chat.finish(ALICE, a1, done("Answer one."));
      const a2 = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "two", browserHistory: [] });
      await chat.finish(ALICE, a2, done("Answer two."));
      const again = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "two", regenerate: a2.questionId!, browserHistory: [] });
      expect(again.history).toEqual([{ role: "user", text: "one" }, { role: "assistant", text: "Answer one." }]);
    });

    const failedAnswer = { text: "", steps: [], outcome: null, votes: [], durationMs: 10, status: "failed" as const };

    it("a failed new answer keeps the old one saved (nothing is removed); the screen and a reload show the failed turn with Retry", async () => {
      const old = await first();
      const again = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", regenerate: old.questionId!, browserHistory: [] });
      await chat.finish(ALICE, again, failedAnswer);
      expect((await chat.load(ALICE, VAULT)).turns.map((t) => [t.answer, t.state])).toEqual([["", "failed"]]);
      expect((await db.select().from(chatMessages)).map((m) => m.text).sort()).toEqual(["", "Old answer.", "q", "q"]);
    });

    it("a Retry of a failed regenerate keeps the link: the old answer stays out of the history, and goes once the retry is answered", async () => {
      const old = await first();
      const failed = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", regenerate: old.questionId!, browserHistory: [] });
      await chat.finish(ALICE, failed, failedAnswer);
      const retried = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
      expect(retried).toMatchObject({ saved: true, history: [], replaces: old.questionId });
      // The failed try went with the retry (removeEarlierTry); the original answer is still saved but not shown.
      expect((await chat.load(ALICE, VAULT)).turns.map((t) => [t.id, t.state])).toEqual([[retried.questionId, "interrupted"]]);
      expect(await chat.finish(ALICE, retried, done("Third time."))).toBe(true);
      expect((await chat.load(ALICE, VAULT)).turns.map((t) => [t.id, t.answer, t.state])).toEqual([[retried.questionId, "Third time.", "done"]]);
      expect((await db.select().from(chatMessages)).map((m) => m.text).sort()).toEqual(["Third time.", "q"]);
    });

    it("the link persists with the question: it is not held in memory between the failed try and its Retry", async () => {
      const old = await first();
      const failed = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", regenerate: old.questionId!, browserHistory: [] });
      await chat.finish(ALICE, failed, failedAnswer);
      // A fresh application object over the same database, as after a restart or on another server.
      const elsewhere = createSideChat(new ChatRepository(db));
      const retried = await elsewhere.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
      expect(retried.replaces).toBe(old.questionId);
      expect(retried.history).toEqual([]);
    });

    it("if removing the old answer fails, both stay (never none) and the failure is reported", async () => {
      const old = await first();
      const flaky = Object.assign(Object.create(new ChatRepository(db)) as ChatRepository, {
        removeReplaced: () => {
          throw new Error("connection refused");
        },
      });
      const sideChat = createSideChat(flaky);
      const again = await sideChat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", regenerate: old.questionId!, browserHistory: [] });
      const reported: unknown[] = [];
      expect(await sideChat.finish(ALICE, again, done("New answer."), (error) => reported.push(error))).toBe(true);
      expect(reported).toHaveLength(1);
      // Both stay saved, the reload shows the new one only (what the screen shows), and the old one is still out of the history.
      expect((await db.select().from(chatMessages)).map((m) => m.text).sort()).toEqual(["New answer.", "Old answer.", "q", "q"]);
      expect((await chat.load(ALICE, VAULT)).turns.map((t) => t.answer)).toEqual(["New answer."]);
    });

    it("is refused for a question that is not the newest done turn, or whose text differs; nothing is saved", async () => {
      const old = await first();
      const newer = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "second", browserHistory: [] });
      await chat.finish(ALICE, newer, done("Second answer."));
      for (const attempt of [
        { text: "q", regenerate: old.questionId! },
        { text: "other words", regenerate: newer.questionId! },
        { text: "second", regenerate: "00000000-0000-4000-8000-000000000000" },
      ]) {
        const refused = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, browserHistory: [], ...attempt });
        expect(refused.saved).toBe(false);
        expect(refused.error).toBeInstanceOf(RegenerateRefusedError);
      }
      expect(await db.select().from(chatMessages)).toHaveLength(4);
    });

    it("is refused for a question whose answer failed (that is Retry's job)", async () => {
      const lost = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
      await chat.finish(ALICE, lost, { text: "", steps: [], outcome: null, votes: [], durationMs: 10, status: "failed" });
      const refused = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", regenerate: lost.questionId!, browserHistory: [] });
      expect(refused.error).toBeInstanceOf(RegenerateRefusedError);
    });

    it("another wallet cannot regenerate in somebody else's thread", async () => {
      const old = await first();
      const refused = await chat.start({ owner: BOB, treasury: VAULT, threadId: T1, text: "q", regenerate: old.questionId!, browserHistory: [] });
      expect(refused.error).toBeInstanceOf(ThreadRefusedError);
      expect((await chat.load(ALICE, VAULT)).turns.map((t) => t.answer)).toEqual(["Old answer."]);
    });
  });

  describe("the + button (openNew)", () => {
    it("creates the empty chat now: it is listed as New chat and opens with no turns", async () => {
      expect(await chat.openNew(ALICE, VAULT, T1)).toBe(T1);
      expect(await chat.load(ALICE, VAULT)).toMatchObject({ threadId: T1, threads: [{ id: T1, title: "New chat" }], turns: [] });
      expect(await db.select().from(chatThreads)).toHaveLength(1);
    });

    it("an empty chat is reused: + again piles up nothing, whatever id the browser made", async () => {
      await chat.openNew(ALICE, VAULT, T1);
      expect(await chat.openNew(ALICE, VAULT, T2)).toBe(T1);
      expect(await chat.openNew(ALICE, VAULT, T1)).toBe(T1);
      expect(await db.select().from(chatThreads)).toHaveLength(1);
    });

    it("once the chat has a message the next + makes a new one, and the first message gives the title", async () => {
      await chat.openNew(ALICE, VAULT, T1);
      const first = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "What if SOL drops 30%?", browserHistory: [] });
      await chat.finish(ALICE, first, done("A lot."));
      expect(await chat.openNew(ALICE, VAULT, T2)).toBe(T2);
      expect((await chat.load(ALICE, VAULT)).threads.map((t) => [t.id, t.title])).toEqual([[T2, "New chat"], [T1, "What if SOL drops 30%?"]]);
    });

    it("an empty chat of another wallet, treasury or network is not reused; an id that is somebody else's is refused", async () => {
      await chat.openNew(ALICE, VAULT, T1);
      expect(await chat.openNew(BOB, VAULT, T2)).toBe(T2);
      expect(await chat.openNew(ALICE, { ...VAULT, network: "devnet" }, "33333333-3333-4333-8333-333333333333")).toBe("33333333-3333-4333-8333-333333333333");
      // Bob names Alice's thread id with no empty chat of his own in this treasury on devnet.
      expect(await chat.openNew(BOB, { ...VAULT, network: "devnet" }, T1)).toBeNull();
    });
  });

  describe("many threads for one wallet and treasury", () => {
    it("each client-made id is its own thread, listed last used first with the first question as the title", async () => {
      const one = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "Who is 9xQe...2Lm?", browserHistory: [] });
      await chat.finish(ALICE, one, done("A new address."));
      const two = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T2, text: "What if SOL drops 30%?", browserHistory: [] });
      await chat.finish(ALICE, two, done("You'd lose a lot."));
      expect(one.threadId).not.toBe(two.threadId);
      const view = await chat.load(ALICE, VAULT);
      expect(view.threads.map((t) => [t.id, t.title])).toEqual([
        [T2, "What if SOL drops 30%?"],
        [T1, "Who is 9xQe...2Lm?"],
      ]);
      // Without an id the last used opens; with one, that thread opens.
      expect(view).toMatchObject({ threadId: T2, turns: [{ text: "What if SOL drops 30%?" }] });
      expect(await chat.load(ALICE, VAULT, T1)).toMatchObject({ threadId: T1, turns: [{ text: "Who is 9xQe...2Lm?", answer: "A new address." }] });
    });

    it("writing to an older thread makes it the last used", async () => {
      await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "first", browserHistory: [] });
      await chat.start({ owner: ALICE, treasury: VAULT, threadId: T2, text: "second", browserHistory: [] });
      await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "first again", browserHistory: [] });
      expect((await chat.load(ALICE, VAULT)).threads.map((t) => t.id)).toEqual([T1, T2]);
    });

    it("a thread's history is its own: another thread's questions never reach the model", async () => {
      const one = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "in thread one", browserHistory: [] });
      await chat.finish(ALICE, one, done("Answer one."));
      const two = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T2, text: "in thread two", browserHistory: [] });
      expect(two.history).toEqual([]);
    });

    it("an id for a thread that does not exist yet creates it, and the same id again finds it (the client-id conflict)", async () => {
      const [a, b] = await Promise.all([
        chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "one", browserHistory: [] }),
        chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "two", browserHistory: [] }),
      ]);
      expect(a.saved && b.saved).toBe(true);
      expect(await db.select().from(chatThreads)).toHaveLength(1);
    });
  });

  it("each network of a treasury has its own threads", async () => {
    await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "mainnet question", browserHistory: [] });
    expect(await chat.load(ALICE, { ...VAULT, network: "devnet" })).toMatchObject({ threadId: null, threads: [], turns: [] });
  });

  it("Retry replaces an interrupted or failed question instead of keeping it twice", async () => {
    const lost = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    const retried = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
    expect(retried.threadId).toBe(lost.threadId);
    expect(retried.history).toEqual([]);
    await chat.finish(ALICE, retried, { text: "", steps: [], outcome: null, votes: [], durationMs: 10, status: "failed" });
    const again = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
    await chat.finish(ALICE, again, done("Now it works."));
    expect((await chat.load(ALICE, VAULT)).turns).toMatchObject([{ text: "q", answer: "Now it works.", state: "done" }]);
  });

  it("Retry saves the new question first and removes the earlier try only after: a failure in between loses nothing", async () => {
    const lost = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    await chat.finish(ALICE, lost, { text: "", steps: [], outcome: null, votes: [], durationMs: 10, status: "failed" });
    const calls: string[] = [];
    const spy = Object.create(new ChatRepository(db)) as ChatRepository;
    for (const name of ["addUserMessage", "removeEarlierTry"] as const) {
      const original = ChatRepository.prototype[name] as (...args: unknown[]) => Promise<unknown>;
      (spy as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
        calls.push(name);
        return original.apply(spy, args);
      };
    }
    const retried = await createSideChat(spy).start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
    expect(calls).toEqual(["addUserMessage", "removeEarlierTry"]);
    expect(retried).toMatchObject({ saved: true });
    expect((await chat.load(ALICE, VAULT)).turns.map((t) => [t.id, t.state])).toEqual([[retried.questionId, "interrupted"]]);
  });

  it("Retry when removing the earlier try fails: the new turn is saved and runs, the earlier one stays beside it", async () => {
    const lost = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    const down = new Error("connection refused");
    const flaky = Object.assign(Object.create(new ChatRepository(db)) as ChatRepository, {
      removeEarlierTry: () => {
        throw down;
      },
    });
    const retried = await createSideChat(flaky).start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
    expect(retried).toMatchObject({ saved: true, retryError: down });
    expect(retried.error).toBeUndefined();
    // Nothing was lost: both questions are there, and the earlier one is not in the model's history.
    expect((await chat.load(ALICE, VAULT)).turns.map((t) => t.id)).toEqual([lost.questionId, retried.questionId]);
    expect(retried.history).toEqual([]);
  });

  it("Retry when saving the new question fails: the earlier try is still there", async () => {
    const lost = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    await chat.finish(ALICE, lost, { text: "", steps: [], outcome: null, votes: [], durationMs: 10, status: "failed" });
    const flaky = Object.assign(Object.create(new ChatRepository(db)) as ChatRepository, {
      addUserMessage: () => {
        throw new Error("connection refused");
      },
    });
    const retried = await createSideChat(flaky).start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
    expect(retried.saved).toBe(false);
    expect((await chat.load(ALICE, VAULT)).turns).toMatchObject([{ id: lost.questionId, state: "failed" }]);
  });

  it("Retry never removes a turn that was answered well in the meantime", async () => {
    const first = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    // The page asked to retry a turn it saw as failed, but the first run finished and was saved as done.
    await chat.finish(ALICE, first, done("It worked after all."));
    const retried = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", retry: true, browserHistory: [] });
    expect(retried.history).toEqual([
      { role: "user", text: "q" },
      { role: "assistant", text: "It worked after all." },
    ]);
    expect((await chat.load(ALICE, VAULT)).turns.map((t) => t.state)).toEqual(["done", "interrupted"]);
  });

  it("asking the same thing again without Retry keeps both", async () => {
    const one = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    await chat.finish(ALICE, one, done("A."));
    await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    expect((await chat.load(ALICE, VAULT)).turns).toHaveLength(2);
  });

  it("turns that run at once each keep their own answer", async () => {
    const a = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "question A", browserHistory: [] });
    const b = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "question B", browserHistory: [] });
    expect(b.threadId).toBe(a.threadId);
    await chat.finish(ALICE, b, done("answer to B"));
    await chat.finish(ALICE, a, done("answer to A"));
    expect((await chat.load(ALICE, VAULT)).turns.map((t) => [t.text, t.answer, t.state])).toEqual([
      ["question A", "answer to A", "done"],
      ["question B", "answer to B", "done"],
    ]);
  });

  it("a turn's answer can be saved once", async () => {
    const started = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
    expect(await chat.finish(ALICE, started, done("First."))).toBe(true);
    expect(await chat.finish(ALICE, started, done("Second."))).toBe(false);
    expect((await chat.load(ALICE, VAULT)).turns.map((t) => t.answer)).toEqual(["First."]);
  });

  it("two first messages at once share one thread", async () => {
    const [a, b] = await Promise.all([
      chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "one", browserHistory: [] }),
      chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "two", browserHistory: [] }),
    ]);
    expect(a.saved && b.saved).toBe(true);
    expect(a.threadId).toBe(b.threadId);
    expect(await db.select().from(chatThreads)).toHaveLength(1);
  });

  describe("when the database fails for a logged-in wallet", () => {
    const down = new Error("connection refused");
    const repository = (broken: Partial<Record<"listThreads" | "thread" | "ensureThread" | "messages" | "addUserMessage" | "addAnswer", () => never>>) =>
      Object.assign(Object.create(new ChatRepository(db)) as ChatRepository, broken);
    const fail = () => {
      throw down;
    };

    it("start does not save, reports the error and never falls back to the browser's history", async () => {
      const broken = createSideChat(repository({ ensureThread: fail }));
      const started = await broken.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "now", browserHistory: [{ role: "user", text: "forged history" }] });
      expect(started).toEqual({ saved: false, threadId: null, questionId: null, history: [], error: down });
      expect(await broken.finish(ALICE, started, done("Answer."))).toBe(false);
    });

    it("a failure after the thread was found keeps what was loaded as history, but does not claim to have saved", async () => {
      const good = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "one", browserHistory: [] });
      await chat.finish(ALICE, good, done("Answer one."));
      const broken = createSideChat(repository({ addUserMessage: fail }));
      const started = await broken.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "two", browserHistory: [{ role: "user", text: "forged history" }] });
      expect(started).toMatchObject({ saved: false, questionId: null, error: down });
      expect(started.history).toEqual([
        { role: "user", text: "one" },
        { role: "assistant", text: "Answer one." },
      ]);
    });

    it("load throws, so the caller can say so (the thread is never shown as empty)", async () => {
      const broken = createSideChat(repository({ listThreads: fail }));
      await expect(broken.load(ALICE, VAULT)).rejects.toBe(down);
    });

    it("finish throws when the answer cannot be written", async () => {
      const started = await chat.start({ owner: ALICE, treasury: VAULT, threadId: T1, text: "q", browserHistory: [] });
      const broken = createSideChat(repository({ addAnswer: fail }));
      await expect(broken.finish(ALICE, started, done("A."))).rejects.toBe(down);
    });
  });
});
