import { describe, expect, it } from "vitest";

import { readSendingBotToken, readDevBotToken, readPollForwardUrl, readTelegramApiRoot, readWebhookSecret } from "@/features/telegram/data/telegram-env";

describe("Telegram env", () => {
  it("answers as the production bot only on Vercel's production deployment, as the dev bot everywhere else", () => {
    const env = { TELEGRAM_BOT_TOKEN: "1:prod", DEV_BOT_TOKEN: "2:dev", VERCEL: "1" };
    expect(readSendingBotToken({ ...env, VERCEL_ENV: "production" })).toBe("1:prod");
    expect(readSendingBotToken({ ...env, VERCEL_ENV: "preview" })).toBe("2:dev");
    expect(readSendingBotToken({ ...env, VERCEL_ENV: "development" })).toBe("2:dev");
    expect(readSendingBotToken({ TELEGRAM_BOT_TOKEN: "1:prod", DEV_BOT_TOKEN: "2:dev" })).toBe("2:dev");
  });

  it("a preview deployment without DEV_BOT_TOKEN fails loudly instead of answering as the production bot", () => {
    expect(() => readSendingBotToken({ TELEGRAM_BOT_TOKEN: "1:prod", VERCEL: "1", VERCEL_ENV: "preview" })).toThrow("DEV_BOT_TOKEN is not set");
  });

  it("never falls back from the dev token to the production one", () => {
    expect(() => readDevBotToken({ TELEGRAM_BOT_TOKEN: "1:prod" })).toThrow("DEV_BOT_TOKEN is not set");
    expect(() => readSendingBotToken({ TELEGRAM_BOT_TOKEN: "1:prod" })).toThrow("DEV_BOT_TOKEN is not set");
  });

  it("takes a webhook secret only in Telegram's alphabet (1-256 of A-Z a-z 0-9 _ -)", () => {
    expect(readWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: " abc_DEF-123 " })).toBe("abc_DEF-123");
    expect(readWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "has space" })).toBeNull();
    expect(readWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "x".repeat(257) })).toBeNull();
    expect(readWebhookSecret({})).toBeNull();
  });

  it("reads the API root and the forward URL as http(s) URLs, without a trailing slash", () => {
    expect(readTelegramApiRoot({ TELEGRAM_API_ROOT: "http://127.0.0.1:4794/" })).toBe("http://127.0.0.1:4794");
    expect(readTelegramApiRoot({ TELEGRAM_API_ROOT: "ftp://x" })).toBeUndefined();
    expect(readPollForwardUrl({ TELEGRAM_POLL_FORWARD_URL: "http://localhost:3100/api/telegram/webhook" })).toBe("http://localhost:3100/api/telegram/webhook");
    expect(readPollForwardUrl({})).toBeUndefined();
  });
});
