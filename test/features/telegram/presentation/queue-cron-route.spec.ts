import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatQuestionRepository, RECOVER_AFTER_MS } from "@/features/telegram/data/chat-question-repository";
import type { AnswerJob } from "@/features/telegram/domain/answer-job";
import { QUESTION_LEASE_MS } from "@/features/telegram/domain/chat-limiter";
import { handleQueueCron, recoverQueues } from "@/features/telegram/presentation/queue-cron-route";

import { HOOK_TIMEOUT_MS, T0, testDatabase } from "../application/fakes";
import { question } from "../domain/chat-limiter-contract";

const CHAT = -1003141592653;
const QUIET = -1002718281828;

describe("the queue backstop (cron): chats that went quiet still get their questions started", () => {
  const database = testDatabase();
  let clock = T0;
  const store = () => new ChatQuestionRepository(database.db, () => clock);

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    clock = T0;
    await database.reset();
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  it("starts a question whose start failed with no resend, and leaves a fresh one to its webhook", async () => {
    await store().admit(question(QUIET, 1));
    const started: AnswerJob[] = [];
    const start = vi.fn(async (job: AnswerJob) => void started.push(job));
    const tell = vi.fn(async () => {});
    expect(await recoverQueues(store(), start, tell)).toEqual({ chats: 0, started: 0, told: 0, failed: 0 });
    clock = T0 + RECOVER_AFTER_MS + 1;
    expect(await recoverQueues(store(), start, tell)).toEqual({ chats: 1, started: 1, told: 0, failed: 0 });
    expect(started).toEqual([question(QUIET, 1)]);
    // Marked started: the next pass starts nothing more.
    expect(await recoverQueues(store(), start, tell)).toMatchObject({ started: 0 });
  });

  it("a run that died past the lease: its member is told once, and the queued one behind it is started", async () => {
    const s = store();
    await s.admit(question(CHAT, 1));
    await s.admit(question(CHAT, 2));
    await s.dispatched(CHAT, question(CHAT, 1).key);
    await s.claim(CHAT, question(CHAT, 1).key, "step_dead");
    const started: AnswerJob[] = [];
    const told: AnswerJob[] = [];
    clock = T0 + QUESTION_LEASE_MS;
    expect(await recoverQueues(store(), async (job) => void started.push(job), async (job) => void told.push(job))).toEqual({ chats: 1, started: 1, told: 1, failed: 0 });
    expect(told).toEqual([question(CHAT, 1)]);
    expect(started).toEqual([question(CHAT, 2)]);
    // Told once: the next pass tells nobody again.
    expect(await recoverQueues(store(), async () => {}, async (job) => void told.push(job))).toMatchObject({ told: 0 });
    expect(told).toHaveLength(1);
  });

  it("a start that fails is counted and left for the next pass", async () => {
    await store().admit(question(QUIET, 1));
    clock = T0 + RECOVER_AFTER_MS + 1;
    expect(await recoverQueues(store(), async () => { throw new Error("queue down"); }, async () => {})).toEqual({ chats: 1, started: 0, told: 0, failed: 1 });
    expect(await store().unstarted(QUIET)).toEqual(question(QUIET, 1));
  });
});

describe("GET /api/cron/telegram-queue: the secret", () => {
  const get = (authorization?: string) => new Request("http://localhost/api/cron/telegram-queue", { headers: authorization ? { authorization } : {} });

  it("refuses a missing or wrong bearer, and everyone when CRON_SECRET is unset, starting nothing", async () => {
    const start = vi.fn(async () => {});
    vi.stubEnv("CRON_SECRET", "cron_s3cret");
    try {
      for (const header of [undefined, "Bearer wrong", "cron_s3cret", "Bearer cron_s3cretx"]) expect((await handleQueueCron(get(header), start)).status).toBe(401);
      vi.stubEnv("CRON_SECRET", "");
      expect((await handleQueueCron(get("Bearer cron_s3cret"), start)).status).toBe(401);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(start).not.toHaveBeenCalled();
  });
});
