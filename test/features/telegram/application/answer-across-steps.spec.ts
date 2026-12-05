import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createAnswerProgress } from "@/features/telegram/application/answer-progress";
import { createQuestionAnswerer, type AnswerDeps, type Thought } from "@/features/telegram/application/answer-question";
import type { AskThresh } from "@/features/telegram/application/ask-thresh";
import { ChatQuestionRepository } from "@/features/telegram/data/chat-question-repository";
import { ChatTurnRepository } from "@/features/telegram/data/chat-turn-repository";
import { ProgressRepository } from "@/features/telegram/data/progress-repository";
import type { AnswerJob } from "@/features/telegram/domain/answer-job";
import { ANSWER_FAILED_LINE, LOST_LINE, PLACEHOLDER_LINE } from "@/features/telegram/domain/copy";
import { telegramActions } from "@/features/treasury/data/db/schema";

import { ADMIN, HOOK_TIMEOUT_MS, T0, WALLET, fakeApi, proposes, says, stableRuleAction, testDatabase } from "./fakes";

const CHAT = -1003141592653;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const job = (over: Partial<AnswerJob> = {}): AnswerJob => ({ key: `${CHAT}:812`, chatId: CHAT, messageId: 42, text: "what do we hold?", from: { id: ADMIN.id, name: ADMIN.name }, ...over });

/**
 * The workflow runs each step in its own invocation, maybe on another instance: here every step gets a fresh
 * answerer (nothing kept in memory between them) over the same Neon tables, as the "use step" wrappers do.
 */
describe("answering one question across separate steps (Neon state, fake Telegram)", () => {
  const database = testDatabase();
  let clock = T0;
  let api: ReturnType<typeof fakeApi>;
  let ask: ReturnType<typeof vi.fn<AskThresh>>;

  const stepAnswerer = (over: Partial<AnswerDeps> = {}) => {
    const now = () => clock;
    return createQuestionAnswerer({
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      ask,
      limiter: new ChatQuestionRepository(database.db, now),
      memory: new ChatTurnRepository(database.db, now),
      progress: createAnswerProgress({ api, now, store: new ProgressRepository(database.db, now), every: () => () => {} }),
      now,
      ...over,
    });
  };

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    const treasuryId = (await database.treasuries.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Studio treasury" })).id;
    await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    clock = T0;
    api = fakeApi();
    ask = vi.fn<AskThresh>(async (question) => {
      // Each progress edit runs in the background: let it land before the next tool step.
      question.onStep?.({ tool: "coin_market" } as never);
      await settle();
      question.onStep?.({ tool: "coin_news" } as never); // too soon after the first edit: skipped
      await settle();
      clock += 2_000;
      question.onStep?.({ tool: "get_holdings" } as never);
      await settle();
      return says("It holds 3 coins.");
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  it("placeholder → agent (with a progress edit) → answer in place of the placeholder → chat released", async () => {
    const guard = new ChatQuestionRepository(database.db, () => clock);
    expect(await guard.admit(job())).toBe("ok");
    expect(await stepAnswerer().claim(job(), "step_claim")).toBe(true);

    await stepAnswerer().begin(job());
    clock += 2_000;
    const thought = await stepAnswerer().think(job());
    await stepAnswerer().deliver(job(), thought, { requestKey: "step_deliver" });
    await stepAnswerer().finish(job());

    expect(api.placeholders).toEqual([{ chatId: CHAT, messageId: 900, text: PLACEHOLDER_LINE, replyToMessageId: 42 }]);
    expect(api.edits.map((e) => e.text)).toEqual(["Reading coin prices…", "Reading the balances…"]);
    expect(api.deleted).toEqual([{ chatId: CHAT, messageId: 900 }]);
    expect(api.sent).toEqual([{ chatId: CHAT, text: "It holds 3 coins.", replyToMessageId: 42 }]);
    expect(await new ChatTurnRepository(database.db, () => clock).recall(CHAT)).toEqual([
      { role: "user", text: "what do we hold?" },
      { role: "assistant", text: "It holds 3 coins." },
    ]);
    expect(await guard.admit(job({ key: `${CHAT}:813`, messageId: 43 }))).toBe("ok");
  });

  it("every step is safe to run twice (a retried step): one placeholder, one answer, one memory entry", async () => {
    await stepAnswerer().begin(job());
    await stepAnswerer().begin(job());
    const thought = await stepAnswerer().think(job());
    await stepAnswerer().deliver(job(), thought, { requestKey: "s" });
    await stepAnswerer().deliver(job(), thought, { requestKey: "s" });
    await stepAnswerer().finish(job());
    await stepAnswerer().finish(job());
    expect(api.placeholders).toHaveLength(1);
    expect(api.sent.map((s) => s.text)).toEqual(["It holds 3 coins."]);
    expect(api.deleted).toHaveLength(1);
  });

  it("a retried delivery of proposals sends each one's buttons once (keyed by the step id)", async () => {
    ask.mockResolvedValue(proposes(stableRuleAction()));
    const thought = await stepAnswerer().think(job());
    await stepAnswerer().deliver(job(), thought, { requestKey: "step_01" });
    await stepAnswerer().deliver(job(), thought, { requestKey: "step_01" });
    expect(api.buttons).toHaveLength(1);
    expect(await database.db.select().from(telegramActions)).toHaveLength(1);
  });

  it("a delivery that failed after the answer went out sends no error line on top", async () => {
    const thought: Thought = { kind: "answer", answer: says("It holds 3 coins.") };
    await stepAnswerer().begin(job());
    await stepAnswerer().deliver(job(), thought);
    await stepAnswerer().fail(job());
    expect(api.sent.map((s) => s.text)).toEqual(["It holds 3 coins."]);
  });

  it("proposals already sent, then the delivery failed: no error line follows them", async () => {
    ask.mockResolvedValue(proposes(stableRuleAction()));
    await stepAnswerer().begin(job());
    const thought = await stepAnswerer().think(job());
    // The same repository, but saving the proposal's message id fails after the buttons were sent.
    const broken = Object.assign(Object.create(database.telegram) as typeof database.telegram, { setActionMessage: async () => { throw new Error("db blip"); } });
    await expect(stepAnswerer({ telegram: broken }).deliver(job(), thought, { requestKey: "step_x" })).rejects.toThrow("db blip");
    await stepAnswerer().fail(job());
    expect(api.buttons).toHaveLength(1);
    expect(api.sent.map((s) => s.text)).not.toContain(ANSWER_FAILED_LINE);
  });

  it("the treasury buttons already sent: no error line follows them either", async () => {
    await stepAnswerer().begin(job());
    await stepAnswerer().deliver(job(), { kind: "choose", ids: [] });
    await stepAnswerer().fail(job());
    expect(api.sent.map((s) => s.text)).not.toContain(ANSWER_FAILED_LINE);
  });

  it("finish hands the chat's next queued question to the same run, in arrival order", async () => {
    const guard = new ChatQuestionRepository(database.db, () => clock);
    const second = job({ key: `${CHAT}:813`, messageId: 43, text: "and the second?" });
    const third = job({ key: `${CHAT}:814`, messageId: 44, text: "and the third?" });
    expect(await guard.admit(job())).toBe("ok");
    expect(await guard.admit(second)).toBe("queued");
    expect(await guard.admit(third)).toBe("queued");
    expect(await stepAnswerer().finish(job())).toEqual(second);
    expect(await stepAnswerer().finish(second)).toEqual(third);
    expect(await stepAnswerer().finish(third)).toBeNull();
  });

  it("a question lost to a dead run: its placeholder becomes the 'lost track' line, once; nothing if it was answered", async () => {
    await stepAnswerer().begin(job());
    await stepAnswerer().lost(job());
    await stepAnswerer().lost(job());
    expect(api.deleted).toEqual([{ chatId: CHAT, messageId: 900 }]);
    expect(api.sent).toEqual([{ chatId: CHAT, text: LOST_LINE, replyToMessageId: 42 }]);

    const answered = job({ key: `${CHAT}:813`, messageId: 43 });
    await stepAnswerer().deliver(answered, { kind: "say", text: "Done." });
    await stepAnswerer().lost(answered);
    expect(api.sent.map((s) => s.text)).toEqual([LOST_LINE, "Done."]);
  });

  it("when the agent failed, fail puts the error line in place of the placeholder, and finish frees the chat", async () => {
    const guard = new ChatQuestionRepository(database.db, () => clock);
    await guard.admit(job());
    await stepAnswerer().begin(job());
    await expect(stepAnswerer({ ask: vi.fn(async () => { throw new Error("offline"); }) }).think(job())).rejects.toThrow();
    await stepAnswerer().fail(job());
    await stepAnswerer().finish(job());
    expect(api.deleted).toEqual([{ chatId: CHAT, messageId: 900 }]);
    expect(api.sent.map((s) => s.text)).toEqual([ANSWER_FAILED_LINE]);
    expect(await guard.admit(job({ key: `${CHAT}:900`, messageId: 44 }))).toBe("ok");
  });

  it("the agent step sees the memory an earlier run wrote (another instance)", async () => {
    await new ChatTurnRepository(database.db, () => clock).remember(CHAT, { question: "suggest a rule", answer: "Keep SOL under 50%." });
    await stepAnswerer().think(job({ text: "and now?" }));
    expect(ask.mock.calls[0][0].history).toEqual([
      { role: "user", text: "suggest a rule" },
      { role: "assistant", text: "Keep SOL under 50%." },
    ]);
  });

  it("a treasury the group dropped while the run waited: the step says so instead of answering", async () => {
    const thought = await stepAnswerer().think(job({ only: "00000000-0000-0000-0000-000000000000" }));
    expect(thought.kind).toBe("say");
    expect(ask).not.toHaveBeenCalled();
  });
});
