import { FatalError, RetryableError } from "workflow";

import { answerJobSchema, type AnswerJob } from "../domain/answer-job";
import { classifyTelegramError } from "../domain/telegram-error";
import type { QuestionAnswerer, Thought } from "./answer-question";

/**
 * The bodies of the answer workflow's steps, with the answerer injected (the "use step" wrappers in
 * answer-workflow build the real one; specs pass fakes). They add what a durable step needs on top of the
 * answerer: input checks, and which failures are worth a retry (Workflow retries a step unless it throws
 * FatalError; RetryableError sets the delay; docs: foundations/errors-and-retries).
 */

/**
 * The agent step is retried only when it failed fast (our choice, 2026-12-05): a failure in the first
 * seconds is likely transient (a database or network blip) and costs little to repeat, but after a long
 * run a retry would keep the member waiting as long again and bill the model twice, so the error line goes
 * out instead. The step itself allows one retry (maxRetries 1), never the default three.
 */
export const THINK_RETRY_WINDOW_MS = 15_000;

/** Errors carry the error's name only: a driver or Telegram message could echo hosts, ids or text. */
const nameOf = (error: unknown) => (error instanceof Error ? error.name : "unknown error");

/** A job that does not parse will not parse on a retry: bad input is fatal. */
export function checkJob(job: unknown): AnswerJob {
  const parsed = answerJobSchema.safeParse(job);
  if (!parsed.success) throw new FatalError("the answer job is malformed");
  return parsed.data as AnswerJob;
}

/** A Telegram failure as a step error: 429 waits as long as Telegram says, other 4xx give up, the rest retry. */
export function telegramStepError(error: unknown, what: string): Error {
  if (FatalError.is(error) || RetryableError.is(error)) return error as Error;
  const failure = classifyTelegramError(error);
  if (failure.kind === "wait") return new RetryableError(`${what}: Telegram asked to wait`, { retryAfter: failure.retryAfterMs });
  if (failure.kind === "give up") return new FatalError(`${what}: Telegram refused (${nameOf(error)})`);
  return new Error(`${what} failed (${nameOf(error)})`);
}

/** owner: the claiming step's id (getStepMetadata().stepId), the same on its retries. */
export async function claimTurn(answerer: Pick<QuestionAnswerer, "claim">, job: unknown, owner: string): Promise<boolean> {
  return answerer.claim(checkJob(job), owner);
}

export async function beginAnswer(answerer: Pick<QuestionAnswerer, "begin">, job: unknown): Promise<void> {
  await answerer.begin(checkJob(job));
}

export async function thinkAnswer(answerer: Pick<QuestionAnswerer, "think">, job: unknown, now: () => number): Promise<Thought> {
  const checked = checkJob(job);
  const startedAt = now();
  try {
    return await answerer.think(checked);
  } catch (error) {
    if (now() - startedAt >= THINK_RETRY_WINDOW_MS) throw new FatalError(`the agent failed after a long run (${nameOf(error)}); not retried`);
    throw new Error(`the agent failed (${nameOf(error)})`);
  }
}

/** requestKey: the step's id (getStepMetadata().stepId, stable across its retries), so a retry never sends a proposal twice. */
export async function deliverAnswer(answerer: Pick<QuestionAnswerer, "deliver">, job: unknown, thought: Thought, requestKey: string): Promise<void> {
  const checked = checkJob(job);
  try {
    await answerer.deliver(checked, thought, { requestKey });
  } catch (error) {
    throw telegramStepError(error, "delivering the answer");
  }
}

export async function failAnswer(answerer: Pick<QuestionAnswerer, "fail">, job: unknown): Promise<void> {
  await answerer.fail(checkJob(job));
}

/**
 * What cleanup hands back: the chat's next queued question (now this run's, or null), and whether this run has
 * answered its share (cap) and must pass it to a fresh run instead of answering it.
 */
export type Handoff = { next: AnswerJob | null; freshRun: boolean };

export async function finishAnswer(answerer: Pick<QuestionAnswerer, "finish">, job: unknown, answered = 0, cap = Number.POSITIVE_INFINITY): Promise<Handoff> {
  const next = await answerer.finish(checkJob(job));
  return { next, freshRun: next !== null && answered >= cap };
}
