import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HookConflictError } from "workflow/errors";

import type { AskThresh } from "@/features/telegram/application/ask-thresh";
import { createCallbackHandler } from "@/features/telegram/application/handle-callback";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { ChatQuestionRepository } from "@/features/telegram/data/chat-question-repository";
import type { AnswerJob } from "@/features/telegram/domain/answer-job";
import { QUESTION_LEASE_MS } from "@/features/telegram/domain/chat-limiter";
import { LOST_LINE, QUEUED_LINE } from "@/features/telegram/domain/copy";
import type { BotHandlers } from "@/features/telegram/presentation/create-bot";
import { SECRET_HEADER, handleTelegramWebhook, startOnce } from "@/features/telegram/presentation/webhook-route";

import { BOT, HOOK_TIMEOUT_MS, T0, WALLET, fakeApi, testDatabase } from "../application/fakes";

const SECRET = "s3cret_Token-1";
const CHAT = -1003141592653;

const post = (body: unknown, headers: Record<string, string> = { [SECRET_HEADER]: SECRET }) =>
  new Request("http://localhost/api/telegram/webhook", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

/** "@thresh_treasury_bot <text>" in the linked group, as Telegram delivers it. */
const mentionUpdate = (updateId: number, text = "what do we hold?", messageId = 42) => ({
  update_id: updateId,
  message: {
    message_id: messageId,
    date: 0,
    chat: { id: CHAT, type: "supergroup", title: "Studio team" },
    from: { id: 501, is_bot: false, first_name: "Maya", username: "maya" },
    text: `@${BOT.username} ${text}`,
    entities: [{ type: "mention", offset: 0, length: BOT.username.length + 1 }],
  },
});

function recordingHandlers() {
  const message = vi.fn(async () => {});
  const callback = vi.fn(async () => {});
  const handlers = vi.fn(async () => Object.assign({}, { message: Object.assign(message, { resume: vi.fn(), answerer: {} }), callback }) as unknown as BotHandlers);
  return { message, callback, handlers };
}

describe("POST /api/telegram/webhook", () => {
  describe("the secret header", () => {
    it("refuses a missing or wrong secret with 401 and reads nothing", async () => {
      const { handlers } = recordingHandlers();
      const cases: Record<string, string>[] = [{}, { [SECRET_HEADER]: "wrong" }, { [SECRET_HEADER]: `${SECRET}x` }];
      for (const headers of cases) {
        const response = await handleTelegramWebhook(post(mentionUpdate(1), headers), { secret: SECRET, handlers });
        expect(response.status).toBe(401);
      }
      expect(handlers).not.toHaveBeenCalled();
    });

    it("refuses everyone when TELEGRAM_WEBHOOK_SECRET is not set", async () => {
      const { handlers } = recordingHandlers();
      expect((await handleTelegramWebhook(post(mentionUpdate(1)), { secret: null, handlers })).status).toBe(401);
      expect(handlers).not.toHaveBeenCalled();
    });
  });

  it("answers 400 for a body that is not a Telegram update", async () => {
    const { handlers } = recordingHandlers();
    expect((await handleTelegramWebhook(post("not json"), { secret: SECRET, handlers })).status).toBe(400);
    expect((await handleTelegramWebhook(post({ hello: 1 }), { secret: SECRET, handlers })).status).toBe(400);
  });

  it("acknowledges and ignores updates the bot does not handle (edits, channel posts, joins, stickers)", async () => {
    const { handlers } = recordingHandlers();
    const ignored = [
      { update_id: 2, edited_message: mentionUpdate(0).message },
      { update_id: 3, channel_post: { message_id: 1, date: 0, chat: { id: -100, type: "channel" }, text: "hi" } },
      { update_id: 4, my_chat_member: {} },
      { update_id: 5, message: { message_id: 9, date: 0, chat: { id: CHAT, type: "supergroup" }, sticker: {} } },
    ];
    for (const update of ignored) expect((await handleTelegramWebhook(post(update), { secret: SECRET, handlers })).status).toBe(200);
    expect(handlers).not.toHaveBeenCalled();
  });

  it("hands a text message and a button tap to the handlers, with the update id", async () => {
    const { handlers, message, callback } = recordingHandlers();
    await handleTelegramWebhook(post(mentionUpdate(7)), { secret: SECRET, handlers });
    expect(message).toHaveBeenCalledWith(expect.objectContaining({ chatId: CHAT, messageId: 42, updateId: 7 }));
    const tap = { update_id: 8, callback_query: { id: "cb1", from: { id: 501, is_bot: false, first_name: "Maya" }, chat_instance: "x", data: "a:1:save", message: { message_id: 900, date: 0, chat: { id: CHAT, type: "supergroup" } } } };
    await handleTelegramWebhook(post(tap), { secret: SECRET, handlers });
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ id: "cb1", chatId: CHAT, messageId: 900, data: "a:1:save", updateId: 8 }));
  });

  describe("failures", () => {
    const failingWith = (error: unknown) => {
      const { handlers, message } = recordingHandlers();
      message.mockRejectedValue(error);
      return handlers;
    };
    const telegramError = (code: number) => Object.assign(new Error(`Call failed! (${code})`), { name: "GrammyError", error_code: code });

    it("a database or start failure answers 500 (Telegram sends the update again) and logs the error's name only", async () => {
      const log = vi.fn();
      const response = await handleTelegramWebhook(post(mentionUpdate(9)), { secret: SECRET, handlers: failingWith(new Error("postgres://user:hunter2@host/db")), log });
      expect(response.status).toBe(500);
      expect(log).toHaveBeenCalledWith("telegram webhook: update failed (Error)");
      expect(JSON.stringify(log.mock.calls)).not.toContain("hunter2");
    });

    it("a Telegram 4xx (the bot was removed, a message is gone) answers 200: a resend would fail the same way", async () => {
      for (const code of [400, 403]) expect((await handleTelegramWebhook(post(mentionUpdate(9)), { secret: SECRET, handlers: failingWith(telegramError(code)), log: vi.fn() })).status).toBe(200);
    });

    it("a Telegram 429 or 5xx answers 500: worth the resend", async () => {
      for (const code of [429, 502]) expect((await handleTelegramWebhook(post(mentionUpdate(9)), { secret: SECRET, handlers: failingWith(telegramError(code)), log: vi.fn() })).status).toBe(500);
    });

    it("handlers that can't be built (config, database, getMe) answer 500, and our config errors are logged as they are", async () => {
      const log = vi.fn();
      const handlers = vi.fn(async () => { throw new Error("DEV_BOT_TOKEN is not set"); });
      expect((await handleTelegramWebhook(post(mentionUpdate(9)), { secret: SECRET, handlers, log })).status).toBe(500);
      expect(log).toHaveBeenCalledWith("telegram webhook: handlers unavailable (DEV_BOT_TOKEN is not set)");
    });
  });

  it("startOnce ignores a duplicate start (HookConflictError) and passes other failures on", async () => {
    await expect(startOnce(async () => { throw new HookConflictError("tg:update:1:2", "wrun_1", { kind: "start" }); })({})).resolves.toBeUndefined();
    await expect(startOnce(async () => { throw new Error("queue down"); })({})).rejects.toThrow("queue down");
  });

  describe("with the real message handler and the Neon guard (fake Telegram, fake workflow start)", () => {
    const database = testDatabase();
    let api: ReturnType<typeof fakeApi>;
    let started: AnswerJob[];
    let startFails: boolean;
    let ask: ReturnType<typeof vi.fn<AskThresh>>;
    let handlers: () => Promise<BotHandlers>;

    beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
    beforeEach(async () => {
      await database.reset();
      const treasuryId = (await database.treasuries.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Studio treasury" })).id;
      await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
      api = fakeApi();
      started = [];
      startFails = false;
      // The agent never runs in the route: it would take seconds.
      ask = vi.fn<AskThresh>(() => new Promise(() => {}));
      const deps = { api, telegram: database.telegram, treasuries: database.treasuries, ask, limiter: new ChatQuestionRepository(database.db, () => T0), now: () => T0 };
      const message = createMessageHandler({
        ...deps,
        bot: BOT,
        dispatch: startOnce(async (job: AnswerJob) => {
          if (startFails) throw new Error("queue down");
          if (started.some((s) => s.key === job.key)) throw new HookConflictError(job.key);
          started.push(job);
        }),
      });
      const callback = createCallbackHandler({ ...deps, execute: async () => ({ line: "", buttons: [] }), resume: message.resume, dispatchSave: async () => {} });
      handlers = async () => ({ message, callback });
    }, HOOK_TIMEOUT_MS);
    afterAll(() => database.close(), HOOK_TIMEOUT_MS);

    it("starts one run for the question and answers 200 at once, without running the agent", async () => {
      const t = Date.now();
      const response = await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers });
      expect(response.status).toBe(200);
      expect(Date.now() - t).toBeLessThan(2_000);
      expect(ask).not.toHaveBeenCalled();
      expect(started).toEqual([{ key: `${CHAT}:812`, chatId: CHAT, messageId: 42, text: "what do we hold?", from: { id: 501, name: "Maya", username: "maya" } }]);
      expect(api.sent).toEqual([]);
    });

    it("the same update delivered twice starts one run and says nothing the second time", async () => {
      await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers });
      const again = await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers });
      expect(again.status).toBe(200);
      expect(started).toHaveLength(1);
      expect(api.sent).toEqual([]);
    });

    it("a second question while the first is running is queued (no second run yet) and told so briefly", async () => {
      await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers });
      expect((await handleTelegramWebhook(post(mentionUpdate(813, "and now?", 43)), { secret: SECRET, handlers })).status).toBe(200);
      expect(started.map((j) => j.key)).toEqual([`${CHAT}:812`]);
      expect(api.sent).toEqual([{ chatId: CHAT, text: QUEUED_LINE, replyToMessageId: 43 }]);
    });

    it("a run that cannot be started answers 500 and says nothing; Telegram's resend starts it", async () => {
      startFails = true;
      expect((await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers, log: vi.fn() })).status).toBe(500);
      expect(api.sent).toEqual([]);
      expect(started).toEqual([]);
      startFails = false;
      expect((await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers })).status).toBe(200);
      expect(started.map((j) => j.key)).toEqual([`${CHAT}:812`]);
      expect(api.sent).toEqual([]);
    });

    it("a run that died mid-answer past the lease: the next message tells its member to ask again, once, and is started itself", async () => {
      const earlier = new ChatQuestionRepository(database.db, () => T0 - QUESTION_LEASE_MS);
      await earlier.admit({ key: `${CHAT}:810`, chatId: CHAT, messageId: 40, text: "lost?" });
      await earlier.dispatched(CHAT, `${CHAT}:810`);
      await earlier.claim(CHAT, `${CHAT}:810`, "step_dead");
      await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers });
      await handleTelegramWebhook(post(mentionUpdate(813, "and now?", 43)), { secret: SECRET, handlers });
      expect(api.sent).toEqual([
        { chatId: CHAT, text: LOST_LINE, replyToMessageId: 40 },
        { chatId: CHAT, text: QUEUED_LINE, replyToMessageId: 43 },
      ]);
      expect(started.map((j) => j.key)).toEqual([`${CHAT}:812`]);
    });

    it("a crash between taking a question and starting its run: the next message in the chat starts it first", async () => {
      // Taken, but no run started and none marked (the instance died in between).
      await new ChatQuestionRepository(database.db, () => T0).admit({ key: `${CHAT}:811`, chatId: CHAT, messageId: 41, text: "lost?" });
      await handleTelegramWebhook(post(mentionUpdate(812)), { secret: SECRET, handlers });
      expect(started.map((j) => j.key)).toEqual([`${CHAT}:811`]);
      expect(api.sent).toEqual([{ chatId: CHAT, text: QUEUED_LINE, replyToMessageId: 42 }]);
    });
  });
});
