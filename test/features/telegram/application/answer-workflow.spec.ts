import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { QuestionAnswerer, Thought } from "@/features/telegram/application/answer-question";
import type { AnswerJob } from "@/features/telegram/domain/answer-job";
import { HookConflictError } from "workflow/errors";

/**
 * The workflow functions run here as plain async functions ("use workflow" / "use step" are only strings
 * outside the Workflow build): the order of steps, what runs when one fails, and the queue loop. Step
 * retries are Workflow's and are not exercised; each step builds the answerer from server-answer, mocked here.
 */
const answerer = vi.hoisted(() => ({ current: undefined as unknown as QuestionAnswerer }));
const finisher = vi.hoisted(() => ({ finishById: vi.fn(), unconfirmed: vi.fn() }));
vi.mock("@/features/telegram/application/server-answer", () => ({ createServerAnswerer: () => answerer.current, createServerActionFinisher: () => finisher }));
const startRun = vi.hoisted(() => vi.fn(async () => ({ runId: "wrun_fresh" })));
vi.mock("workflow/api", () => ({ start: startRun }));
vi.mock("workflow", async (importOriginal) => ({ ...(await importOriginal<typeof import("workflow")>()), getStepMetadata: () => ({ stepId: "step_test" }) }));

const { answerQuestionWorkflow } = await import("@/features/telegram/application/answer-workflow");
const { saveActionWorkflow } = await import("@/features/telegram/application/save-workflow");

const job = (n: number): AnswerJob => ({ key: `-100:${n}`, chatId: -100, messageId: n, text: `question ${n}` });
const THOUGHT: Thought = { kind: "answer", answer: { text: "Three coins.", actions: [], notes: [], changeRequested: false } };

function fakeAnswerer(over: Partial<QuestionAnswerer> = {}) {
  const calls: string[] = [];
  const track = <A extends unknown[], R>(name: string, result: (...args: A) => R) => vi.fn(async (...args: A) => {
    calls.push(`${name} ${(args[0] as AnswerJob).messageId}`);
    return result(...args);
  });
  const fake = {
    claim: track("claim", () => true),
    begin: track("begin", () => undefined),
    think: track("think", () => THOUGHT),
    deliver: track("deliver", () => undefined),
    fail: track("fail", () => undefined),
    lost: track("lost", () => undefined),
    finish: track("finish", () => null),
    answer: vi.fn(),
    ...over,
  } as unknown as QuestionAnswerer;
  return { fake, calls };
}

describe("answerQuestionWorkflow (steps as plain functions, fake answerer)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("claim → placeholder → agent → deliver → cleanup, for one question", async () => {
    const { fake, calls } = fakeAnswerer();
    answerer.current = fake;
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["answer"] });
    expect(calls).toEqual(["claim 1", "begin 1", "think 1", "deliver 1", "finish 1"]);
    expect(fake.claim).toHaveBeenCalledWith(job(1), "step_test");
  });

  it("a placeholder step that fails for good (Neon down) still sends the error line and releases the chat", async () => {
    const { fake, calls } = fakeAnswerer({ begin: vi.fn(async () => { throw new Error("db down"); }) });
    answerer.current = fake;
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["failed"] });
    expect(calls).toEqual(["claim 1", "fail 1", "finish 1"]);
  });

  it("an error line that can't be sent still lets cleanup run (and the queue go on)", async () => {
    const { fake, calls } = fakeAnswerer({ think: vi.fn(async () => { throw new Error("model down"); }), fail: vi.fn(async () => { throw new Error("telegram down"); }) });
    answerer.current = fake;
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["failed"] });
    expect(calls).toEqual(["claim 1", "begin 1", "finish 1"]);
  });

  it("goes on with the chat's queued questions, each with its own claim and placeholder, in the order cleanup hands them over", async () => {
    const next: Record<number, AnswerJob | null> = { 1: job(2), 2: job(3), 3: null };
    const { fake, calls } = fakeAnswerer();
    (fake.finish as ReturnType<typeof vi.fn>).mockImplementation(async (j: AnswerJob) => {
      calls.push(`finish ${j.messageId}`);
      return next[j.messageId];
    });
    answerer.current = fake;
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["answer", "answer", "answer"] });
    expect(calls.filter((c) => c.startsWith("begin") || c.startsWith("deliver"))).toEqual(["begin 1", "deliver 1", "begin 2", "deliver 2", "begin 3", "deliver 3"]);
  });

  it("a question another run already claimed (a duplicate start) is left to that run: nothing sent, no cleanup", async () => {
    const { fake, calls } = fakeAnswerer({ claim: vi.fn(async () => false) });
    answerer.current = fake;
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["skipped"] });
    expect(calls).toEqual([]);
    expect(fake.finish).not.toHaveBeenCalled();
  });
});

describe("answerQuestionWorkflow: the run cap (continue as new)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("TELEGRAM_RUN_QUESTION_CAP", "2");
  });
  afterEach(() => vi.unstubAllEnvs());

  const queueOf = (next: Record<number, AnswerJob | null>) => {
    const { fake, calls } = fakeAnswerer();
    (fake.finish as ReturnType<typeof vi.fn>).mockImplementation(async (j: AnswerJob) => next[j.messageId]);
    answerer.current = fake;
    return calls;
  };

  it("after its share of questions the run starts a fresh run for the next one, keyed by its hook token, and ends", async () => {
    const calls = queueOf({ 1: job(2), 2: job(3), 3: null });
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["answer", "answer", "continued"] });
    expect(calls.filter((c) => c.startsWith("begin"))).toEqual(["begin 1", "begin 2"]);
    expect(startRun).toHaveBeenCalledWith(answerQuestionWorkflow, [job(3)], { hook: { token: "tg:update:-100:3" } });
  });

  it("a fresh run already live for that question (a retried hand-off) is not an error", async () => {
    startRun.mockRejectedValueOnce(new HookConflictError("tg:update:-100:3", "wrun_x", { kind: "start" }));
    queueOf({ 1: job(2), 2: job(3), 3: null });
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["answer", "answer", "continued"] });
  });

  it("an empty queue at the cap just ends: no fresh run", async () => {
    queueOf({ 1: job(2), 2: null });
    expect(await answerQuestionWorkflow(job(1))).toEqual({ outcomes: ["answer", "answer"] });
    expect(startRun).not.toHaveBeenCalled();
  });
});

describe("saveActionWorkflow", () => {
  const callback = { id: "cb1", chatId: -100, messageId: 900, data: "a:1:save", from: { id: 501, name: "Maya" } } as never;

  beforeEach(() => vi.clearAllMocks());

  it("makes the change in one step", async () => {
    await saveActionWorkflow({ actionId: "a1", callback });
    expect(finisher.finishById).toHaveBeenCalledWith("a1", callback);
    expect(finisher.unconfirmed).not.toHaveBeenCalled();
  });

  it("a change step that fails for good marks the action unconfirmed instead of leaving it running", async () => {
    finisher.finishById.mockRejectedValueOnce(new Error("function timed out"));
    await saveActionWorkflow({ actionId: "a1", callback });
    expect(finisher.unconfirmed).toHaveBeenCalledWith("a1", callback);
  });
});
