import { getStepMetadata } from "workflow";

import type { AnswerJob } from "../domain/answer-job";
import type { Thought } from "./answer-question";
import type { Handoff } from "./answer-steps";

export type AnswerOutcome = Thought["kind"] | "failed" | "skipped" | "continued";

/**
 * "Answer a member message" as a durable workflow (user, 2026-12-05, Shape A; docs/telegram-durable-bot.md).
 * The webhook starts a run for the question whose turn it is; when it is done the run goes on with the chat's
 * next queued question, one at a time in arrival order, until none is left (user, 2026-12-05: queue, don't
 * drop). The workflow only orders the steps; each step builds its clients itself (Workflow passes step
 * arguments by value: plain JSON, no clients or model instances; docs: foundations/serialization).
 *
 * Per question: claim → placeholder → agent (one step, progress edits from inside it) → deliver → cleanup.
 * A claim another run holds ends this run (a duplicate start). When any step before cleanup fails for good,
 * the error line goes out instead; only cleanup may end the run early (then the lease takes over).
 *
 * A run answers at most TELEGRAM_RUN_QUESTION_CAP questions (25): then it starts a fresh run for the next one
 * and ends ("continue as new"), so a chat that never goes quiet never grows one run's event log toward
 * Workflow's per-run limits (review, 2026-12-05; numbers in docs/telegram-durable-bot.md).
 */
export async function answerQuestionWorkflow(first: AnswerJob): Promise<{ outcomes: AnswerOutcome[] }> {
  "use workflow";
  const outcomes: AnswerOutcome[] = [];
  let job: AnswerJob | null = first;
  while (job) {
    if (!(await claimTurnStep(job))) {
      outcomes.push("skipped");
      break;
    }
    let outcome: AnswerOutcome = "failed";
    try {
      await startPlaceholderStep(job);
      const thought = await runAgentStep(job);
      await deliverStep(job, thought);
      outcome = thought.kind;
    } catch {
      try {
        await sendFailureStep(job);
      } catch {
        // The chat must still be released and its queue go on.
      }
    }
    outcomes.push(outcome);
    const handoff: Handoff = await cleanupStep(job, outcomes.length);
    if (handoff.next && handoff.freshRun) {
      await continueInFreshRunStep(handoff.next);
      outcomes.push("continued");
      break;
    }
    job = handoff.next;
  }
  return { outcomes };
}

async function claimTurnStep(job: AnswerJob): Promise<boolean> {
  "use step";
  const [{ createServerAnswerer }, { claimTurn }] = await Promise.all([import("./server-answer"), import("./answer-steps")]);
  return claimTurn(createServerAnswerer(), job, getStepMetadata().stepId);
}
claimTurnStep.maxRetries = 3;

async function startPlaceholderStep(job: AnswerJob): Promise<void> {
  "use step";
  const [{ createServerAnswerer }, { beginAnswer }] = await Promise.all([import("./server-answer"), import("./answer-steps")]);
  await beginAnswer(createServerAnswerer(), job);
}
// The placeholder is cosmetic and its Telegram failures are swallowed: a retry is for a database blip only.
startPlaceholderStep.maxRetries = 2;

async function runAgentStep(job: AnswerJob): Promise<Thought> {
  "use step";
  const [{ createServerAnswerer }, { thinkAnswer }] = await Promise.all([import("./server-answer"), import("./answer-steps")]);
  return thinkAnswer(createServerAnswerer(), job, Date.now);
}
// One retry at most, and only after a fast failure (see THINK_RETRY_WINDOW_MS).
runAgentStep.maxRetries = 1;

async function deliverStep(job: AnswerJob, thought: Thought): Promise<void> {
  "use step";
  const [{ createServerAnswerer }, { deliverAnswer }] = await Promise.all([import("./server-answer"), import("./answer-steps")]);
  await deliverAnswer(createServerAnswerer(), job, thought, getStepMetadata().stepId);
}
deliverStep.maxRetries = 3;

async function sendFailureStep(job: AnswerJob): Promise<void> {
  "use step";
  const [{ createServerAnswerer }, { failAnswer }] = await Promise.all([import("./server-answer"), import("./answer-steps")]);
  await failAnswer(createServerAnswerer(), job);
}
sendFailureStep.maxRetries = 2;

async function cleanupStep(job: AnswerJob, answered: number): Promise<Handoff> {
  "use step";
  const [{ createServerAnswerer }, { finishAnswer }, { readRunQuestionCap }] = await Promise.all([import("./server-answer"), import("./answer-steps"), import("../data/telegram-env")]);
  return finishAnswer(createServerAnswerer(), job, answered, readRunQuestionCap());
}
// Releasing the chat and handing on its queue matters: retried like any database write (a retry hands on the same question).
cleanupStep.maxRetries = 3;

/**
 * Continue as new: the next queued question (already taken over by this run in cleanup) goes to a fresh run.
 * Keyed by its own hook token, so a retry of this step, or any other start for that question while the fresh
 * run is live, starts nothing more (HookConflictError); the fresh run's claim covers the rest.
 */
async function continueInFreshRunStep(next: AnswerJob): Promise<void> {
  "use step";
  const [{ start }, { HookConflictError }, { answerHookToken }] = await Promise.all([import("workflow/api"), import("workflow/errors"), import("../domain/answer-job")]);
  try {
    await start(answerQuestionWorkflow, [next], { hook: { token: answerHookToken(next.key) } });
  } catch (error) {
    if (!HookConflictError.is(error)) throw error;
  }
}
// If it never starts, the question waits out the lease and is offered again (the next message or the cron starts it).
continueInFreshRunStep.maxRetries = 3;
