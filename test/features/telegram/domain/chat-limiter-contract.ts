import { beforeEach, expect, it } from "vitest";

import type { AnswerJob } from "@/features/telegram/domain/answer-job";
import { HOUR_MS, QUESTION_LEASE_MS, type ChatLimiter } from "@/features/telegram/domain/chat-limiter";

const T0 = new Date("2026-12-05T10:00:00Z").getTime();
/** A supergroup id: far past 32 bits and negative. */
const CHAT = -1003141592653;
const OTHER = -1009999999999;

/** The n-th question in a chat (update n, message n). */
export const question = (chatId: number, n: number): AnswerJob => ({ key: `${chatId}:${n}`, chatId, messageId: n, text: `question ${n}` });

/**
 * What every ChatLimiter must do (the in-memory one and the Neon one): one question answered at a time per
 * chat, the others queued in arrival order and handed on by the finishing run, 20 an hour, each update once,
 * one claim per question, and nothing dropped when a run dies (the lease).
 */
export function chatLimiterContract(make: (now: () => number, perHour?: number) => ChatLimiter, reset: () => Promise<void> = async () => {}) {
  let clock = T0;
  const now = () => clock;
  const q = (n: number, chatId = CHAT) => question(chatId, n);

  beforeEach(async () => {
    clock = T0;
    await reset();
  });

  it("the first question in an idle chat runs now, the next ones queue, another chat runs alongside", async () => {
    const limiter = make(now);
    expect(await limiter.admit(q(1))).toBe("ok");
    expect(await limiter.admit(q(2))).toBe("queued");
    expect(await limiter.admit(q(3))).toBe("queued");
    expect(await limiter.admit(q(1, OTHER))).toBe("ok");
  });

  it("unstarted hands out the current question until a run is started for it; a queued one is not handed out", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.admit(q(2));
    expect(await limiter.unstarted(CHAT)).toEqual(q(1));
    expect(await limiter.unstarted(CHAT)).toEqual(q(1));
    await limiter.dispatched(CHAT, q(1).key);
    expect(await limiter.unstarted(CHAT)).toBeNull();
  });

  it("the finishing run takes the queued questions over in arrival order, then the chat is idle again", async () => {
    const limiter = make(now);
    for (const n of [1, 2, 3]) await limiter.admit(q(n));
    expect(await limiter.finishAndTakeNext(CHAT, q(1).key)).toEqual(q(2));
    // Taken over by that run: nothing for anyone else to start.
    expect(await limiter.unstarted(CHAT)).toBeNull();
    expect(await limiter.finishAndTakeNext(CHAT, q(2).key)).toEqual(q(3));
    expect(await limiter.finishAndTakeNext(CHAT, q(3).key)).toBeNull();
    expect(await limiter.admit(q(4))).toBe("ok");
  });

  it("a retried cleanup takes over the same next question, never a second one", async () => {
    const limiter = make(now);
    for (const n of [1, 2, 3]) await limiter.admit(q(n));
    expect(await limiter.finishAndTakeNext(CHAT, q(1).key)).toEqual(q(2));
    expect(await limiter.finishAndTakeNext(CHAT, q(1).key)).toEqual(q(2));
  });

  it("a finish with another question's key frees nothing (a late cleanup of an old run)", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.admit(q(2));
    expect(await limiter.finishAndTakeNext(CHAT, `${CHAT}:99`)).toBeNull();
    expect(await limiter.unstarted(CHAT)).toEqual(q(1));
  });

  it("the same update twice is a duplicate, while it waits, while it runs and after it finished", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.admit(q(2));
    expect(await limiter.admit(q(1))).toBe("duplicate");
    expect(await limiter.admit(q(2))).toBe("duplicate");
    await limiter.finishAndTakeNext(CHAT, q(1).key);
    expect(await limiter.admit(q(1))).toBe("duplicate");
  });

  it("20 an hour, queued ones included; the 21st is refused until the oldest is an hour old", async () => {
    const limiter = make(now);
    for (let n = 1; n <= 20; n += 1) {
      clock = T0 + n * 1000;
      expect(await limiter.admit(q(n))).toBe(n === 1 ? "ok" : "queued");
    }
    expect(await limiter.admit(q(21))).toBe("hourly");
    clock = T0 + 1000 + HOUR_MS + 1;
    expect(await limiter.admit(q(22))).toBe("queued");
  });

  it("a refused question does not count toward the hour", async () => {
    const limiter = make(now, 1);
    expect(await limiter.admit(q(1))).toBe("ok");
    expect(await limiter.admit(q(2))).toBe("hourly");
    clock = T0 + HOUR_MS + 1;
    expect(await limiter.admit(q(2))).toBe("queued");
  });

  it("one claim per question: another run's claim fails, the same step's retry succeeds; queued or finished: no claim", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.admit(q(2));
    expect(await limiter.claim(CHAT, q(1).key, "step_a")).toBe(true);
    expect(await limiter.claim(CHAT, q(1).key, "step_a")).toBe(true);
    expect(await limiter.claim(CHAT, q(1).key, "step_b")).toBe(false);
    expect(await limiter.claim(CHAT, q(2).key, "step_a")).toBe(false);
    await limiter.finishAndTakeNext(CHAT, q(1).key);
    expect(await limiter.claim(CHAT, q(1).key, "step_a")).toBe(false);
    expect(await limiter.claim(CHAT, q(2).key, "step_c")).toBe(true);
  });

  it("past the lease, a question a run had begun is finished (not answered twice) and the next one gets the turn", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.admit(q(2));
    await limiter.dispatched(CHAT, q(1).key);
    await limiter.claim(CHAT, q(1).key, "step_a");
    clock = T0 + QUESTION_LEASE_MS - 1;
    expect(await limiter.unstarted(CHAT)).toBeNull();
    clock = T0 + QUESTION_LEASE_MS;
    expect(await limiter.unstarted(CHAT)).toEqual(q(2));
    expect(await limiter.claim(CHAT, q(1).key, "step_a")).toBe(false);
  });

  it("a question lost that way is handed out once to tell its member, never offered to answer again", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.dispatched(CHAT, q(1).key);
    await limiter.claim(CHAT, q(1).key, "step_a");
    expect(await limiter.takeLost(CHAT)).toEqual([]);
    clock = T0 + QUESTION_LEASE_MS;
    expect(await limiter.unstarted(CHAT)).toBeNull();
    expect(await limiter.takeLost(CHAT)).toEqual([q(1)]);
    expect(await limiter.takeLost(CHAT)).toEqual([]);
    expect(await limiter.unstarted(CHAT)).toBeNull();
  });

  it("past the lease, a question no run began is offered again, not dropped", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.dispatched(CHAT, q(1).key);
    clock = T0 + QUESTION_LEASE_MS - 1;
    expect(await limiter.unstarted(CHAT)).toBeNull();
    clock = T0 + QUESTION_LEASE_MS;
    expect(await limiter.unstarted(CHAT)).toEqual(q(1));
  });

  it("a question offered again after the lease gets a fresh lease: the run that claims it is not taken for dead", async () => {
    const limiter = make(now);
    await limiter.admit(q(1));
    await limiter.dispatched(CHAT, q(1).key);
    clock = T0 + QUESTION_LEASE_MS;
    expect(await limiter.unstarted(CHAT)).toEqual(q(1));
    await limiter.dispatched(CHAT, q(1).key);
    expect(await limiter.claim(CHAT, q(1).key, "step_new")).toBe(true);
    clock = T0 + QUESTION_LEASE_MS + 1;
    expect(await limiter.unstarted(CHAT)).toBeNull();
    expect(await limiter.takeLost(CHAT)).toEqual([]);
    expect(await limiter.claim(CHAT, q(1).key, "step_new")).toBe(true);
    // A whole lease after the re-offer it may be taken for dead again, as any run.
    clock = T0 + 2 * QUESTION_LEASE_MS;
    await limiter.unstarted(CHAT);
    expect(await limiter.takeLost(CHAT)).toEqual([q(1)]);
  });

  it("hand-offs and webhooks at once: each queued question goes to one caller, one runs at a time, in order", async () => {
    const limiter = make(now);
    for (const n of [1, 2, 3, 4]) await limiter.admit(q(n));
    await limiter.dispatched(CHAT, q(1).key);
    const handedOut: string[] = [];
    let current = q(1).key;
    for (let round = 0; round < 3; round += 1) {
      // The run's cleanup (and its retry) races three webhooks looking for something to start.
      const results = await Promise.all([limiter.finishAndTakeNext(CHAT, current), limiter.unstarted(CHAT), limiter.unstarted(CHAT), limiter.finishAndTakeNext(CHAT, current), limiter.unstarted(CHAT)]);
      const [fromCleanup, a, b, retry, c] = results;
      expect(retry?.key).toBe(fromCleanup?.key);
      const fromWebhooks = [a, b, c].filter((j) => j !== null).map((j) => j.key);
      // The cleanup and the webhooks never both get it; webhooks may each see it only until it is marked started.
      const winner = fromCleanup?.key ?? fromWebhooks[0];
      expect(winner).toBe(q(round + 2).key);
      if (fromCleanup) expect(fromWebhooks).toEqual([]);
      else await limiter.dispatched(CHAT, winner);
      handedOut.push(winner);
      current = winner;
    }
    expect(handedOut).toEqual([q(2).key, q(3).key, q(4).key]);
  });

  it("a free chat with questions waiting gives the turn to the oldest (its current one was forgotten)", async () => {
    const limiter = make(now);
    for (const n of [1, 2, 3]) await limiter.admit(q(n));
    await limiter.forget(CHAT, q(1).key);
    expect(await limiter.unstarted(CHAT)).toEqual(q(2));
  });

  it("forget: as if never taken, so the same key may come again", async () => {
    const limiter = make(now, 1);
    await limiter.admit(q(1));
    await limiter.forget(CHAT, q(1).key);
    expect(await limiter.admit(q(1))).toBe("ok");
  });
}
