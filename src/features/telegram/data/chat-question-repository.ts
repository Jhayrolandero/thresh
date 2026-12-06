import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import { telegramQuestions } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { AnswerJob } from "../domain/answer-job";
import { HOUR_MS, MAX_QUESTIONS_PER_HOUR, QUESTION_LEASE_MS, type Admission, type ChatLimiter } from "../domain/chat-limiter";

/** Finished rows are kept this long for dedup: Telegram keeps an undelivered update at most 24 hours (TG-API, Getting updates). */
export const QUESTION_KEEP_MS = 2 * 24 * HOUR_MS;
/** The cron backstop looks only at questions older than this, so it never races a webhook that is starting one. */
export const RECOVER_AFTER_MS = 30_000;

type Rows<T> = { rows: T[] };
const rowsOf = <T>(result: unknown): T[] => (result as Rows<T>).rows;
const at = (ms: number) => new Date(ms).toISOString();

/** Postgres unique_violation, as the driver or Drizzle's wrapper carries it. */
const isUniqueViolation = (error: unknown) => {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
};

/**
 * The chat guard and queue in Neon (telegram_questions), shared by every instance and workflow step. Each
 * method is a few single statements (the Neon HTTP driver has no transactions), each safe on its own: the
 * partial unique index lets only one running unfinished row per chat exist, question_key lets each update in
 * once, and the owner column lets one step answer a question.
 */
export class ChatQuestionRepository implements ChatLimiter {
  constructor(
    private readonly db: TreasuryDb,
    private readonly now: () => number = Date.now,
    private readonly limits: { perHour: number; leaseMs: number } = { perHour: MAX_QUESTIONS_PER_HOUR, leaseMs: QUESTION_LEASE_MS },
  ) {}

  async admit(job: AnswerJob): Promise<Admission> {
    const now = this.now();
    const chatId = job.chatId;
    await this.db.delete(telegramQuestions).where(and(eq(telegramQuestions.chatId, chatId), isNotNull(telegramQuestions.finishedAt), lt(telegramQuestions.receivedAt, new Date(now - QUESTION_KEEP_MS))));

    // Two tries: a question racing another for an idle chat's turn loses on the unique index, and goes in queued.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const inserted = rowsOf<{ running: boolean }>(
        await this.db.execute(sql`
          insert into telegram_questions (chat_id, question_key, received_at, running_since, job)
          select ${chatId}, ${job.key}, ${at(now)}::timestamptz,
                 case when exists (select 1 from telegram_questions where chat_id = ${chatId} and finished_at is null) then null else ${at(now)}::timestamptz end,
                 ${JSON.stringify(job)}::jsonb
          where (select count(*) from telegram_questions where chat_id = ${chatId} and received_at > ${at(now - HOUR_MS)}::timestamptz) < ${this.limits.perHour}
          on conflict do nothing
          returning running_since is not null as running`),
      );
      if (inserted.length > 0) return inserted[0].running ? "ok" : "queued";
      const [why] = rowsOf<{ duplicate: boolean; full: boolean }>(
        await this.db.execute(sql`
          select exists (select 1 from telegram_questions where question_key = ${job.key}) as duplicate,
                 (select count(*) from telegram_questions where chat_id = ${chatId} and received_at > ${at(now - HOUR_MS)}::timestamptz) >= ${this.limits.perHour} as full`),
      );
      if (why?.duplicate) return "duplicate";
      if (why?.full) return "hourly";
    }
    throw new Error("the question could not be admitted");
  }

  /** Gives the chat's turn to its oldest queued question if none is running; takenBy: the run that takes it over. */
  private async promote(chatId: number, takenBy?: string): Promise<AnswerJob | null> {
    const now = at(this.now());
    const take = takenBy === undefined ? sql`` : sql`, dispatched_at = ${now}::timestamptz, handed_from = ${takenBy}`;
    try {
      const [row] = rowsOf<{ job: AnswerJob | null }>(
        await this.db.execute(sql`
          update telegram_questions set running_since = ${now}::timestamptz ${take}
          where id = (select id from telegram_questions where chat_id = ${chatId} and finished_at is null and running_since is null order by seq limit 1)
            -- Checked again on the row itself: a promote that waited on a concurrent one re-reads it (READ COMMITTED
            -- re-evaluates the target row's conditions, not the subselect), so two promotes never take the same row.
            and running_since is null and finished_at is null
            and not exists (select 1 from telegram_questions where chat_id = ${chatId} and finished_at is null and running_since is not null)
          returning job`),
      );
      return row?.job ?? null;
    } catch (error) {
      // Another caller gave the turn away at the same moment: the index kept it to one.
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }

  async unstarted(chatId: number): Promise<AnswerJob | null> {
    const now = this.now();
    const stuck = and(eq(telegramQuestions.chatId, chatId), isNull(telegramQuestions.finishedAt), isNotNull(telegramQuestions.runningSince), lt(telegramQuestions.runningSince, new Date(now - this.limits.leaseMs + 1)));
    // A run began answering it and died: finished and marked lost, never answered again (it may have answered
    // already); the job stays until takeLost hands it to whoever tells the member.
    await this.db.update(telegramQuestions).set({ finishedAt: new Date(now), lostAt: new Date(now) }).where(and(stuck, isNotNull(telegramQuestions.owner)));
    // No run ever began it: offered again, with a fresh lease, so the run that now claims it is not taken for dead on
    // the next look.
    await this.db.update(telegramQuestions).set({ dispatchedAt: null, runningSince: new Date(now) }).where(and(stuck, isNull(telegramQuestions.owner), isNotNull(telegramQuestions.dispatchedAt)));
    await this.promote(chatId);
    const [current] = await this.db
      .select({ job: telegramQuestions.job })
      .from(telegramQuestions)
      .where(and(eq(telegramQuestions.chatId, chatId), isNull(telegramQuestions.finishedAt), isNotNull(telegramQuestions.runningSince), isNull(telegramQuestions.dispatchedAt)))
      .limit(1);
    return current?.job ?? null;
  }

  async dispatched(_chatId: number, key: string): Promise<void> {
    await this.db.update(telegramQuestions).set({ dispatchedAt: new Date(this.now()) }).where(and(eq(telegramQuestions.questionKey, key), isNull(telegramQuestions.dispatchedAt)));
  }

  async claim(_chatId: number, key: string, owner: string): Promise<boolean> {
    const claimed = await this.db
      .update(telegramQuestions)
      .set({ owner })
      .where(and(eq(telegramQuestions.questionKey, key), isNull(telegramQuestions.finishedAt), isNotNull(telegramQuestions.runningSince), sql`(${telegramQuestions.owner} is null or ${telegramQuestions.owner} = ${owner})`))
      .returning({ id: telegramQuestions.id });
    return claimed.length > 0;
  }

  async finishAndTakeNext(chatId: number, key: string): Promise<AnswerJob | null> {
    await this.db.update(telegramQuestions).set({ finishedAt: new Date(this.now()), job: null }).where(and(eq(telegramQuestions.questionKey, key), isNull(telegramQuestions.finishedAt)));
    // A retry of the same cleanup: the question it took over the first time. Looked up again after a promote that
    // took nothing, in case the first attempt, running at the same moment, took it in between.
    return (await this.takenBy(chatId, key)) ?? (await this.promote(chatId, key)) ?? (await this.takenBy(chatId, key));
  }

  private async takenBy(chatId: number, key: string): Promise<AnswerJob | null> {
    const [taken] = await this.db
      .select({ job: telegramQuestions.job })
      .from(telegramQuestions)
      .where(and(eq(telegramQuestions.chatId, chatId), eq(telegramQuestions.handedFrom, key), isNull(telegramQuestions.finishedAt), isNotNull(telegramQuestions.runningSince)))
      .limit(1);
    return taken?.job ?? null;
  }

  async takeLost(chatId: number): Promise<AnswerJob[]> {
    // One statement takes each lost question once (its job is cleared as it is returned): told at most once.
    const rows = rowsOf<{ job: AnswerJob; seq: number | string }>(
      await this.db.execute(sql`
        update telegram_questions t set job = null
        from (select id, job, seq from telegram_questions where chat_id = ${chatId} and lost_at is not null and job is not null for update) old
        where t.id = old.id
        returning old.job as job, old.seq as seq`),
    );
    return rows.sort((a, b) => Number(a.seq) - Number(b.seq)).map((r) => r.job);
  }

  async forget(_chatId: number, key: string): Promise<void> {
    await this.db.delete(telegramQuestions).where(eq(telegramQuestions.questionKey, key));
  }

  /** Chats with a question older than RECOVER_AFTER_MS still not finished, or a lost one nobody told yet (the cron backstop calls unstarted and takeLost on each). */
  async chatsToRecover(limit = 50): Promise<number[]> {
    const rows = await this.db
      .selectDistinct({ chatId: telegramQuestions.chatId })
      .from(telegramQuestions)
      .where(or(and(isNull(telegramQuestions.finishedAt), lt(telegramQuestions.receivedAt, new Date(this.now() - RECOVER_AFTER_MS))), and(isNotNull(telegramQuestions.lostAt), isNotNull(telegramQuestions.job))))
      .limit(limit);
    return rows.map((r) => r.chatId);
  }
}
