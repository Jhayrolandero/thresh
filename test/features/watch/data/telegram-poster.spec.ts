import { describe, expect, it } from "vitest";

import { alertBotApi } from "@/features/watch/data/telegram-poster";

const TOKENS = { TELEGRAM_BOT_TOKEN: "1:prod", DEV_BOT_TOKEN: "2:dev" };

describe("which bot posts the watch loop's alerts", () => {
  it("the production bot only on Vercel's production deployment", () => {
    expect(alertBotApi({ ...TOKENS, VERCEL: "1", VERCEL_ENV: "production" }).token).toBe("1:prod");
  });

  it("the dev bot on a preview deployment and locally, never the production one", () => {
    expect(alertBotApi({ ...TOKENS, VERCEL: "1", VERCEL_ENV: "preview" }).token).toBe("2:dev");
    expect(alertBotApi(TOKENS).token).toBe("2:dev");
  });

  it("a preview without DEV_BOT_TOKEN fails loudly instead of posting as the production bot", () => {
    expect(() => alertBotApi({ TELEGRAM_BOT_TOKEN: "1:prod", VERCEL: "1", VERCEL_ENV: "preview" })).toThrow("DEV_BOT_TOKEN is not set");
  });
});
