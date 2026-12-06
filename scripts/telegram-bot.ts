/**
 * Runs the dev Telegram bot (@thresh_test_bot, DEV_BOT_TOKEN) locally with long polling. Never the
 * production token: production gets its updates by webhook (POST /api/telegram/webhook), and grammY's
 * polling would delete that webhook. Refuses to start if the dev bot has a webhook set (then getUpdates
 * can't work anyway; pnpm telegram:webhook delete --dev removes it).
 *
 * With TELEGRAM_POLL_FORWARD_URL set (a local next dev, e.g. http://localhost:3100/api/telegram/webhook)
 * and TELEGRAM_WEBHOOK_SECRET, each update is posted there, so it goes through the same route and the
 * same workflow run as on Vercel. When that server does not answer, or without the variable, the update is
 * handled here, by the same handlers and answer steps (state in Neon either way).
 *
 * Logs "polling as @<name>" once Telegram accepted the token. Prints no token or raw error. Needs
 * DEV_BOT_TOKEN, DATABASE_URL and the agent's env. Only one process may poll a token (a second gets a 409).
 * Run: pnpm bot
 */
import { config } from "dotenv";
import type { Update } from "grammy/types";

import { createBotApi } from "@/features/telegram/data/telegram-api";
import { readDevBotToken, readPollForwardUrl, readTelegramApiRoot, readWebhookSecret } from "@/features/telegram/data/telegram-env";
import { SECRET_HEADER } from "@/features/telegram/presentation/webhook-route";
import { createServerBot } from "@/features/telegram/presentation/server-bot";

config({ quiet: true });

/** Posts the update to the local webhook; false when nothing answered there (then it is handled here). */
function forwarder(url: string, secret: string) {
  return async (update: Update): Promise<boolean> => {
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", [SECRET_HEADER]: secret }, body: JSON.stringify(update), signal: AbortSignal.timeout(10_000) });
      if (response.ok) return true;
      console.error(`forward got HTTP ${response.status}: handling the update here`);
      return false;
    } catch {
      console.error("forward failed (is next dev running?): handling the update here");
      return false;
    }
  };
}

async function main() {
  const token = readDevBotToken();
  const webhook = await createBotApi(token, readTelegramApiRoot()).getWebhookInfo();
  if (webhook.url) throw new Error("the dev bot has a webhook set: run pnpm telegram:webhook delete --dev first");

  const forwardUrl = readPollForwardUrl();
  const secret = readWebhookSecret();
  if (forwardUrl && !secret) throw new Error("TELEGRAM_WEBHOOK_SECRET is not set");
  const bot = createServerBot({ intercept: forwardUrl && secret ? forwarder(forwardUrl, secret) : undefined });
  // A failed update must not stop the bot, and a driver error can echo hosts: name only.
  bot.catch((error) => {
    const cause = error.error;
    console.error(`update failed (${cause instanceof Error ? cause.name : "unknown error"})`);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void bot.stop());
  await bot.start({
    // Messages sent while the bot was off are stale: answering them would spend agent calls on old questions.
    drop_pending_updates: true,
    // Taps on the Save and Cancel buttons of a proposed change arrive as callback queries.
    allowed_updates: ["message", "callback_query"],
    onStart: (info) => console.log(`polling as @${info.username}${forwardUrl ? " (forwarding to the local webhook)" : ""}`),
  });
}

main().catch((error: unknown) => {
  const e = error as { name?: string; message?: string };
  // Our own config errors name env vars or say what to run; anything else: name only.
  const ours = /^[A-Z_]+ is not set$|^the dev bot has a webhook set/.test(e.message ?? "");
  console.error(ours ? `FAIL: ${e.message}` : `FAIL: ${e.name ?? "Error"}`);
  process.exit(1);
});
