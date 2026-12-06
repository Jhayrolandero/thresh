import type { AnswerJob } from "./answer-job";

export const MAX_QUESTIONS_PER_HOUR = 20;
export const HOUR_MS = 60 * 60 * 1000;
/**
 * A question whose turn began this long ago and is still not finished is taken as stuck: its run died or never
 * started. Longer than any answer can take: the agent stops at 25 s and its step runs at most twice (our choice,
 * 2026-12-05; see docs/telegram-durable-bot.md).
 */
export const QUESTION_LEASE_MS = 10 * 60 * 1000;

/**
 * "ok": it is the question's turn now (nothing else in the chat was waiting or running). "queued": the chat is
 * busy; it waits and is answered after the questions before it (user, 2026-12-05: queue, don't drop).
 * "hourly": 20 this hour, not taken. "duplicate": this key was taken before (Telegram sent the update twice).
 */
export type Admission = "ok" | "queued" | "hourly" | "duplicate";

/**
 * Per-chat guard and queue: one question answered at a time per chat, the others in arrival order, at most
 * 20 an hour (brief), each update once. Who answers: whoever gets a job from unstarted (and starts a run for
 * it) or from finishAndTakeNext (the run that just finished a question goes on with the next one). Every
 * answer first claims its question, so two runs never answer the same one.
 */
export type ChatLimiter = {
  /** Takes a question (the job is kept until it is answered). */
  admit(job: AnswerJob): Promise<Admission>;
  /**
   * The chat's current question when no run has it yet: just admitted, its start failed or crashed, or its
   * run never began within the lease. First lets go of a question stuck past the lease (finished if a run
   * had begun answering it, else offered again) and gives the turn to the next queued one if the chat is free.
   * Null: nothing to start (the current one has a run, or the chat is idle).
   */
  unstarted(chatId: number): Promise<AnswerJob | null>;
  /** A run was started for this question. */
  dispatched(chatId: number, key: string): Promise<void>;
  /** The answering step takes the question (owner: its id, the same on its retries); false: another run has it, or it is over. */
  claim(chatId: number, key: string, owner: string): Promise<boolean>;
  /**
   * The question ended (answered or failed): it still counts for the hour. Returns the chat's next queued
   * question, now taken over by the caller (who answers it), or null. Safe to repeat: a retry returns the
   * same next question.
   */
  finishAndTakeNext(chatId: number, key: string): Promise<AnswerJob | null>;
  /**
   * Questions whose run died while answering them and whose lease passed (unstarted closes them), each returned
   * once, ever: the caller tells the member (never answers them again).
   */
  takeLost(chatId: number): Promise<AnswerJob[]>;
  /** As if the question had never been taken (it can't be answered: its member was told so). */
  forget(chatId: number, key: string): Promise<void>;
};

type Row = { job: AnswerJob; seq: number; receivedAt: number; runningSince?: number; dispatched: boolean; handedFrom?: string; owner?: string; finished: boolean; lost?: "untold" | "told" };

/**
 * The guard in this process's memory, with the clock injected: for tests and scripts. A restart forgets it.
 * The bot itself uses the Neon one (data/chat-question-repository), so every instance shares it.
 */
export function createChatLimiter({ now, perHour = MAX_QUESTIONS_PER_HOUR, leaseMs = QUESTION_LEASE_MS }: { now: () => number; perHour?: number; leaseMs?: number }): ChatLimiter {
  const rows = new Map<string, Row>();
  let seq = 0;

  const ofChat = (chatId: number) => [...rows.values()].filter((r) => r.job.chatId === chatId && !r.finished).sort((a, b) => a.seq - b.seq);
  const runningOf = (chatId: number) => ofChat(chatId).find((r) => r.runningSince !== undefined);
  const finish = (row: Row) => Object.assign(row, { finished: true });

  function promote(chatId: number, takenBy?: string): Row | undefined {
    if (runningOf(chatId)) return undefined;
    const next = ofChat(chatId).find((r) => r.runningSince === undefined);
    if (next) Object.assign(next, { runningSince: now() }, takenBy === undefined ? {} : { dispatched: true, handedFrom: takenBy });
    return next;
  }

  return {
    async admit(job) {
      if (rows.has(job.key)) return "duplicate";
      const since = now() - HOUR_MS;
      if ([...rows.values()].filter((r) => r.job.chatId === job.chatId && r.receivedAt > since).length >= perHour) return "hourly";
      const busy = ofChat(job.chatId).length > 0;
      rows.set(job.key, { job, seq: ++seq, receivedAt: now(), runningSince: busy ? undefined : now(), dispatched: false, finished: false });
      return busy ? "queued" : "ok";
    },
    async unstarted(chatId) {
      const running = runningOf(chatId);
      if (running && running.runningSince! <= now() - leaseMs) {
        if (running.owner !== undefined) Object.assign(finish(running), { lost: "untold" });
        else Object.assign(running, { dispatched: false, runningSince: now() });
      }
      promote(chatId);
      const current = runningOf(chatId);
      return current && !current.dispatched ? current.job : null;
    },
    async dispatched(_chatId, key) {
      const row = rows.get(key);
      if (row) row.dispatched = true;
    },
    async claim(_chatId, key, owner) {
      const row = rows.get(key);
      if (!row || row.finished || row.runningSince === undefined || (row.owner !== undefined && row.owner !== owner)) return false;
      row.owner = owner;
      return true;
    },
    async finishAndTakeNext(chatId, key) {
      const row = rows.get(key);
      if (row && !row.finished) finish(row);
      const taken = ofChat(chatId).find((r) => r.runningSince !== undefined && r.handedFrom === key);
      return (taken ?? promote(chatId, key))?.job ?? null;
    },
    async takeLost(chatId) {
      const lost = [...rows.values()].filter((r) => r.job.chatId === chatId && r.lost === "untold").sort((a, b) => a.seq - b.seq);
      for (const row of lost) row.lost = "told";
      return lost.map((r) => r.job);
    },
    async forget(_chatId, key) {
      rows.delete(key);
    },
  };
}
