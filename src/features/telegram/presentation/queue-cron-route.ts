import "server-only";

import { timingSafeEqual } from "node:crypto";

import { readCronSecret } from "@/features/watch/data/watch-env";
import { createServerDb } from "@/features/treasury/data/db/server-db";

import { createServerAnswerer } from "../application/server-answer";
import { ChatQuestionRepository } from "../data/chat-question-repository";
import type { AnswerJob } from "../domain/answer-job";

const NO_STORE = { "cache-control": "no-store" };

function sameSecret(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type QueueRecovery = {
  chatsToRecover(): Promise<number[]>;
  unstarted(chatId: number): Promise<AnswerJob | null>;
  dispatched(chatId: number, key: string): Promise<void>;
  takeLost(chatId: number): Promise<AnswerJob[]>;
};

/**
 * One pass of the queue backstop: for each chat with a question left unfinished, start whatever no run has
 * (a start that failed with no resend after it, a run that never began, or a run that died past the lease and
 * left queued questions behind), after telling the members of questions lost that way (tellLost, once each).
 * The next message or resend in a chat does the same, so this only covers chats that go quiet. Returns how
 * many chats were looked at, runs started, members told, and failures.
 */
export async function recoverQueues(
  store: QueueRecovery,
  start: (job: AnswerJob) => Promise<void>,
  tellLost: (job: AnswerJob) => Promise<void>,
): Promise<{ chats: number; started: number; told: number; failed: number }> {
  const chats = await store.chatsToRecover();
  let started = 0;
  let told = 0;
  let failed = 0;
  for (const chatId of chats) {
    try {
      const job = await store.unstarted(chatId);
      for (const gone of await store.takeLost(chatId)) {
        await tellLost(gone);
        told += 1;
      }
      if (!job) continue;
      await start(job);
      await store.dispatched(chatId, job.key).catch(() => {});
      started += 1;
    } catch {
      failed += 1;
    }
  }
  return { chats: chats.length, started, told, failed };
}

/**
 * GET /api/cron/telegram-queue: the backstop pass, behind "Authorization: Bearer <CRON_SECRET>" like
 * /api/cron/watch (cron-job.org calls both: docs/deploy-cron.md). No secret set: refuses everyone.
 */
export async function handleQueueCron(request: Request, start: (job: AnswerJob) => Promise<void>): Promise<Response> {
  const secret = readCronSecret();
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!secret || !given || !sameSecret(given, secret)) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  try {
    const answerer = createServerAnswerer();
    return Response.json(await recoverQueues(new ChatQuestionRepository(createServerDb()), start, (job) => answerer.lost(job)), { headers: NO_STORE });
  } catch {
    return Response.json({ error: "the pass failed" }, { status: 500, headers: NO_STORE });
  }
}
