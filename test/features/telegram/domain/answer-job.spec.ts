import { describe, expect, it } from "vitest";

import { answerHookToken, answerJobSchema, questionKey } from "@/features/telegram/domain/answer-job";
import { DEFAULT_RETRY_AFTER_MS, classifyTelegramError } from "@/features/telegram/domain/telegram-error";

describe("question keys and hook tokens", () => {
  it("names a question by chat and update id, so a resent update gets the same key", () => {
    expect(questionKey(-1003141592653, 812, { messageId: 42, now: 1 })).toBe("-1003141592653:812");
    expect(questionKey(-1003141592653, 812, { messageId: 99, now: 2 })).toBe("-1003141592653:812");
  });

  it("without an update id, falls back to the message and the time", () => {
    expect(questionKey(-5, undefined, { messageId: 42, now: 7 })).toBe("-5:m42:7");
  });

  it("the run's hook token is tg:update:<chat id>:<update_id> (user, 2026-12-05) and holds no chat text", () => {
    expect(answerHookToken("-1003141592653:812")).toBe("tg:update:-1003141592653:812");
  });

  it("the job schema takes a well-formed job and refuses a broken one", () => {
    expect(answerJobSchema.safeParse({ key: "1:2", chatId: 1, messageId: 2, text: "hi" }).success).toBe(true);
    expect(answerJobSchema.safeParse({ key: "1:2", chatId: 1, messageId: 2, text: "" }).success).toBe(false);
    expect(answerJobSchema.safeParse({ chatId: "1", messageId: 2, text: "hi" }).success).toBe(false);
  });
});

describe("classifyTelegramError", () => {
  it("429 waits as long as Telegram says (retry_after is in seconds)", () => {
    expect(classifyTelegramError({ error_code: 429, parameters: { retry_after: 7 } })).toEqual({ kind: "wait", retryAfterMs: 7000 });
    expect(classifyTelegramError({ error_code: 429 })).toEqual({ kind: "wait", retryAfterMs: DEFAULT_RETRY_AFTER_MS });
  });

  it("other 4xx give up: message not found, can't be edited, bot kicked", () => {
    for (const code of [400, 403, 404]) expect(classifyTelegramError({ error_code: code, description: "Bad Request: message to edit not found" })).toEqual({ kind: "give up" });
  });

  it("5xx, network failures and non-Telegram errors are worth a retry", () => {
    expect(classifyTelegramError({ error_code: 502 })).toEqual({ kind: "retry" });
    expect(classifyTelegramError(new TypeError("fetch failed"))).toEqual({ kind: "retry" });
    expect(classifyTelegramError(null)).toEqual({ kind: "retry" });
  });
});
