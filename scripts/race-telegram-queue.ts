/**
 * Race check of the Telegram question queue against a real Neon database (DATABASE_URL): every query goes over
 * Neon's HTTP driver as its own request, so calls really run at the same time, unlike the PGlite specs (one
 * connection). Needs migration 0015 applied. Uses fake chat ids in a reserved range (-9 000 000 000 000 to
 * -9 000 000 999 999, never a real Telegram chat) and deletes its own rows when done, pass or fail.
 *
 * Scenarios, each on its own fake chat(s):
 *   1. 30 admits for one idle chat at once (each sent twice): exactly one runs now, the rest queue, each key once.
 *   2. Draining that queue with the run's cleanup (and a concurrent retry of it) racing three webhooks per round:
 *      every question answered exactly once, one at a time, in arrival (seq) order; at most one running per chat.
 *   3. Three chats drained at once, same invariants.
 *   4. Two steps claiming one question at once: exactly one wins.
 *   5. A run that died past the lease, with unstarted and takeLost racing: the question is handed out to tell its
 *      member exactly once, and never offered for answering again.
 * Prints PASS/FAIL per check and exits 1 on any failure. Prints no connection string.
 * Run (after pnpm db:migrate): pnpm race:telegram-queue
 */
import { config } from "dotenv";
import { inArray, sql } from "drizzle-orm";

import { ChatQuestionRepository } from "@/features/telegram/data/chat-question-repository";
import type { AnswerJob } from "@/features/telegram/domain/answer-job";
import { QUESTION_LEASE_MS } from "@/features/telegram/domain/chat-limiter";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { telegramQuestions } from "@/features/treasury/data/db/schema";

config({ quiet: true });

const RESERVED_TOP = -9_000_000_000_000;
const RESERVED_SPAN = 1_000_000;
/** A fresh block of fake chat ids for this run, so two runs at once don't collide. */
const base = RESERVED_TOP - Math.floor(Math.random() * (RESERVED_SPAN - 100));
const usedChats: number[] = [];
const chat = (n: number) => {
  const id = base - n;
  usedChats.push(id);
  return id;
};

let failures = 0;
function check(ok: boolean, what: string) {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failures += 1;
}

/** A separate client per caller (Neon HTTP: each query is its own request anyway); limits wide enough for the test. */
const repo = (now: () => number = Date.now) => new ChatQuestionRepository(createServerDb(), now, { perHour: 1000, leaseMs: QUESTION_LEASE_MS });
const job = (chatId: number, n: number): AnswerJob => ({ key: `${chatId}:${n}`, chatId, messageId: n, text: `race question ${n}` });
const db = createServerDb();

async function runningCount(chatId: number): Promise<number> {
  const rows = await db.execute(sql`select count(*)::int as n from telegram_questions where chat_id = ${chatId} and running_since is not null and finished_at is null`);
  return Number((rows as unknown as { rows: { n: number }[] }).rows[0]?.n ?? 0);
}

async function seqOrder(chatId: number): Promise<string[]> {
  const rows = await db.select({ key: telegramQuestions.questionKey }).from(telegramQuestions).where(sql`${telegramQuestions.chatId} = ${chatId}`).orderBy(telegramQuestions.seq);
  return rows.map((r) => r.key);
}

/** Admits n questions for one chat all at once, each sent twice (Telegram's resend arriving with the original). */
async function admitAtOnce(chatId: number, n: number) {
  const jobs = Array.from({ length: n }, (_, i) => job(chatId, i + 1));
  const results = await Promise.all([...jobs, ...jobs].map((j) => repo().admit(j)));
  return { jobs, results };
}

/**
 * Drains a chat's queue the way the app does: a webhook gets the current question from unstarted, marks it
 * started and its run claims it; each round the run's cleanup, a concurrent retry of that cleanup, and three
 * webhooks race. Returns the keys in the order they were answered.
 */
async function drain(chatId: number, total: number): Promise<{ answered: string[]; maxRunning: number; doubleHanded: number }> {
  const answered: string[] = [];
  let maxRunning = 0;
  let doubleHanded = 0;
  let current: AnswerJob | null = await repo().unstarted(chatId);
  if (current) await repo().dispatched(chatId, current.key);
  for (let round = 0; current && round < total * 3; round += 1) {
    const owner = `race-run-${round}`;
    if (!(await repo().claim(chatId, current.key, owner))) break;
    answered.push(current.key);
    maxRunning = Math.max(maxRunning, await runningCount(chatId));
    const [fromCleanup, retry, a, b, c] = await Promise.all([
      repo().finishAndTakeNext(chatId, current.key),
      repo().finishAndTakeNext(chatId, current.key),
      repo().unstarted(chatId),
      repo().unstarted(chatId),
      repo().unstarted(chatId),
    ]);
    const cleanupKey = fromCleanup?.key ?? retry?.key ?? null;
    if (fromCleanup && retry && fromCleanup.key !== retry.key) doubleHanded += 1;
    const webhookKeys = [a, b, c].filter((j): j is AnswerJob => j !== null).map((j) => j.key);
    // Taken over by the run (handed_from) and offered to a webhook as unstarted at once: two answerers.
    if (cleanupKey && webhookKeys.includes(cleanupKey)) doubleHanded += 1;
    if (cleanupKey) current = fromCleanup ?? retry;
    else if (webhookKeys.length > 0) {
      current = [a, b, c].find((j) => j !== null) ?? null;
      if (current) await repo().dispatched(chatId, current.key);
    } else {
      // Nothing handed out this round: whatever is next must still be startable.
      current = await repo().unstarted(chatId);
      if (current) await repo().dispatched(chatId, current.key);
    }
  }
  return { answered, maxRunning, doubleHanded };
}

async function main() {
  const reachable = await db.execute(sql`select to_regclass('public.telegram_questions') is not null as ok, exists (select 1 from information_schema.columns where table_name = 'telegram_questions' and column_name = 'lost_at') as lost`);
  const ready = (reachable as unknown as { rows: { ok: boolean; lost: boolean }[] }).rows[0];
  if (!ready?.ok || !ready.lost) throw new Error("telegram_questions (migration 0015) is not applied: run pnpm db:migrate first");

  // 1. Concurrent admits for one idle chat.
  const one = chat(1);
  const { results } = await admitAtOnce(one, 30);
  check(results.filter((r) => r === "ok").length === 1, "30 admits at once (each twice): exactly one runs now");
  check(results.filter((r) => r === "queued").length === 29, "the other 29 are queued");
  check(results.filter((r) => r === "duplicate").length === 30, "each resend is a duplicate");
  check((await seqOrder(one)).length === 30 && (await runningCount(one)) === 1, "30 rows, one running");

  // 2. Drain it with cleanup, its retry and webhooks racing.
  const order = await seqOrder(one);
  const drained = await drain(one, 30);
  check(drained.answered.length === 30 && new Set(drained.answered).size === 30, `every question answered exactly once (${drained.answered.length})`);
  check(JSON.stringify(drained.answered) === JSON.stringify(order), "answered in arrival (seq) order");
  check(drained.maxRunning <= 1, `never more than one running (${drained.maxRunning})`);
  check(drained.doubleHanded === 0, `no question handed to two answerers (${drained.doubleHanded})`);
  check((await runningCount(one)) === 0, "the chat is idle at the end");

  // 3. Three chats at once.
  const chats = [chat(2), chat(3), chat(4)];
  await Promise.all(chats.map((c) => admitAtOnce(c, 10)));
  const orders = await Promise.all(chats.map(seqOrder));
  const many = await Promise.all(chats.map((c) => drain(c, 10)));
  check(many.every((d, i) => JSON.stringify(d.answered) === JSON.stringify(orders[i])), "three chats drained at once: each in order, each question once");
  check(many.every((d) => d.maxRunning <= 1 && d.doubleHanded === 0), "three chats: one running at a time, nothing handed twice");

  // 4. Two steps claiming one question at once.
  const claimChat = chat(5);
  await repo().admit(job(claimChat, 1));
  const claims = await Promise.all(Array.from({ length: 6 }, (_, i) => repo().claim(claimChat, job(claimChat, 1).key, `step_${i}`)));
  check(claims.filter(Boolean).length === 1, `six claims at once: exactly one wins (${claims.filter(Boolean).length})`);

  // 5. A run that died past the lease: unstarted and takeLost racing.
  const deadChat = chat(6);
  const past = () => Date.now() - QUESTION_LEASE_MS - 60_000;
  await repo(past).admit(job(deadChat, 1));
  await repo(past).admit(job(deadChat, 2));
  await repo(past).dispatched(deadChat, job(deadChat, 1).key);
  await repo(past).claim(deadChat, job(deadChat, 1).key, "step_dead");
  const raced = await Promise.all([repo().unstarted(deadChat), repo().unstarted(deadChat), repo().takeLost(deadChat), repo().takeLost(deadChat), repo().unstarted(deadChat), repo().takeLost(deadChat)]);
  const later = await repo().takeLost(deadChat);
  const lost = [...(raced.filter(Array.isArray) as AnswerJob[][]).flat(), ...later].map((j) => j.key);
  check(lost.length === 1 && lost[0] === job(deadChat, 1).key, `the dead run's question is handed out to tell its member exactly once (${lost.length})`);
  const offered = (raced.filter((r) => !Array.isArray(r)) as (AnswerJob | null)[]).filter((j) => j !== null).map((j) => j.key);
  check(!offered.includes(job(deadChat, 1).key), "and it is never offered for answering again");
  check(offered.length > 0 && offered.every((k) => k === job(deadChat, 2).key), "the question queued behind it gets the turn");
  check(!(await repo().claim(deadChat, job(deadChat, 1).key, "step_dead")), "the dead run can't claim it back");
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "unknown error";
    // Our own messages say what to do; anything else may echo the host: name only.
    console.error(`FAIL: ${/migration 0015|DATABASE_URL/.test(message) ? message : error instanceof Error ? error.name : "error"}`);
    failures += 1;
  })
  .finally(async () => {
    if (usedChats.length > 0) await db.delete(telegramQuestions).where(inArray(telegramQuestions.chatId, usedChats)).catch(() => console.error("cleanup failed: delete rows with chat_id in the reserved range by hand"));
    console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });
