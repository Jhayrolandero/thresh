import { describe, expect, it, vi } from "vitest";
import { FatalError, RetryableError } from "workflow";

import { THINK_RETRY_WINDOW_MS, beginAnswer, checkJob, deliverAnswer, failAnswer, finishAnswer, telegramStepError, thinkAnswer } from "@/features/telegram/application/answer-steps";
import type { QuestionAnswerer, Thought } from "@/features/telegram/application/answer-question";
import type { AnswerJob } from "@/features/telegram/domain/answer-job";

const JOB: AnswerJob = { key: "-100:812", chatId: -100, messageId: 42, text: "what do we hold?", from: { id: 501, name: "Maya" } };
const THOUGHT: Thought = { kind: "answer", answer: { text: "Three coins.", actions: [], notes: [], changeRequested: false } };

/** A Telegram refusal as grammY's GrammyError carries it. */
const telegramError = (code: number, retryAfter?: number) => Object.assign(new Error(`Call failed! (${code})`), { name: "GrammyError", error_code: code, ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}) });

function fakeAnswerer(over: Partial<QuestionAnswerer> = {}): QuestionAnswerer {
  return {
    claim: vi.fn(async () => true),
    begin: vi.fn(async () => {}),
    think: vi.fn(async () => THOUGHT),
    deliver: vi.fn(async () => {}),
    fail: vi.fn(async () => {}),
    lost: vi.fn(async () => {}),
    finish: vi.fn(async () => null),
    answer: vi.fn(async () => {}),
    ...over,
  };
}

describe("the answer workflow's step bodies (fake answerer)", () => {
  it("a malformed job is fatal in every step: retrying cannot fix the input", async () => {
    expect(() => checkJob({ chatId: "x" })).toThrow(FatalError);
    const answerer = fakeAnswerer();
    for (const run of [() => beginAnswer(answerer, {}), () => thinkAnswer(answerer, {}, Date.now), () => deliverAnswer(answerer, {}, THOUGHT, "s"), () => failAnswer(answerer, {}), () => finishAnswer(answerer, {})]) {
      const error = await run().catch((e: unknown) => e);
      expect(FatalError.is(error)).toBe(true);
    }
    expect(answerer.begin).not.toHaveBeenCalled();
  });

  it("each step hands the checked job to its answerer step", async () => {
    const answerer = fakeAnswerer();
    await beginAnswer(answerer, JOB);
    expect(await thinkAnswer(answerer, JOB, Date.now)).toEqual(THOUGHT);
    await deliverAnswer(answerer, JOB, THOUGHT, "step_01");
    await failAnswer(answerer, JOB);
    await finishAnswer(answerer, JOB);
    expect(answerer.begin).toHaveBeenCalledWith(JOB);
    expect(answerer.think).toHaveBeenCalledWith(JOB);
    expect(answerer.deliver).toHaveBeenCalledWith(JOB, THOUGHT, { requestKey: "step_01" });
    expect(answerer.fail).toHaveBeenCalledWith(JOB);
    expect(answerer.finish).toHaveBeenCalledWith(JOB);
  });

  it("cleanup passes the next queued question to a fresh run once this run answered its share (the cap)", async () => {
    const next: AnswerJob = { ...JOB, key: "-100:813", messageId: 43 };
    const answerer = fakeAnswerer({ finish: vi.fn(async () => next) });
    expect(await finishAnswer(answerer, JOB, 24, 25)).toEqual({ next, freshRun: false });
    expect(await finishAnswer(answerer, JOB, 25, 25)).toEqual({ next, freshRun: true });
    expect(await finishAnswer(fakeAnswerer(), JOB, 25, 25)).toEqual({ next: null, freshRun: false });
  });

  describe("the agent step retries only a fast failure", () => {
    it("a failure in the first seconds is a plain error: Workflow retries it (once: maxRetries 1)", async () => {
      let clock = 0;
      const answerer = fakeAnswerer({ think: vi.fn(async () => { clock += 2_000; throw new Error("ECONNRESET"); }) });
      const error = await thinkAnswer(answerer, JOB, () => clock).catch((e: unknown) => e);
      expect(FatalError.is(error)).toBe(false);
      expect((error as Error).message).toContain("Error");
    });

    it("a failure after a long run is fatal: the member gets the error line, not a second long wait", async () => {
      let clock = 0;
      const answerer = fakeAnswerer({ think: vi.fn(async () => { clock += THINK_RETRY_WINDOW_MS; throw new Error("model stalled"); }) });
      const error = await thinkAnswer(answerer, JOB, () => clock).catch((e: unknown) => e);
      expect(FatalError.is(error)).toBe(true);
    });

    it("never puts the cause's text in the step error (it could echo hosts or chat text)", async () => {
      const answerer = fakeAnswerer({ think: vi.fn(async () => { throw new Error("postgres://user:hunter2@host/db"); }) });
      const error = (await thinkAnswer(answerer, JOB, () => 0).catch((e: unknown) => e)) as Error;
      expect(error.message).not.toContain("hunter2");
    });
  });

  describe("delivery: Telegram failures decide the retry", () => {
    it("429 retries after Telegram's retry_after", async () => {
      const before = Date.now();
      const answerer = fakeAnswerer({ deliver: vi.fn(async () => { throw telegramError(429, 5); }) });
      const error = await deliverAnswer(answerer, JOB, THOUGHT, "s").catch((e: unknown) => e);
      expect(RetryableError.is(error)).toBe(true);
      expect((error as RetryableError).retryAfter.getTime()).toBeGreaterThanOrEqual(before + 5000);
    });

    it("a 4xx (message not found, bot removed) is fatal: no retry spamming the chat", async () => {
      const answerer = fakeAnswerer({ deliver: vi.fn(async () => { throw telegramError(400); }) });
      expect(FatalError.is(await deliverAnswer(answerer, JOB, THOUGHT, "s").catch((e: unknown) => e))).toBe(true);
    });

    it("a 5xx or a network failure is retried with the default backoff", async () => {
      for (const cause of [telegramError(502), new TypeError("fetch failed")]) {
        const answerer = fakeAnswerer({ deliver: vi.fn(async () => { throw cause; }) });
        const error = await deliverAnswer(answerer, JOB, THOUGHT, "s").catch((e: unknown) => e);
        expect(FatalError.is(error) || RetryableError.is(error)).toBe(false);
      }
    });

    it("leaves a FatalError or RetryableError as it is", () => {
      const fatal = new FatalError("x");
      expect(telegramStepError(fatal, "y")).toBe(fatal);
    });
  });
});
