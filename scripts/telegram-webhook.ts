/**
 * Sets, shows or removes the bot's Telegram webhook (TG-API setWebhook / getWebhookInfo / deleteWebhook).
 *
 *   pnpm telegram:webhook info   [--dev]
 *   pnpm telegram:webhook set    [--dev] [--drop-pending]
 *   pnpm telegram:webhook delete [--dev] [--drop-pending]
 *
 * set points the webhook at <APP_BASE_URL>/api/telegram/webhook (https only: Telegram refuses anything else)
 * with secret_token = TELEGRAM_WEBHOOK_SECRET and allowed_updates ["message", "callback_query"].
 * --drop-pending drops the updates Telegram is holding (old questions nobody should answer now).
 * The production bot (TELEGRAM_BOT_TOKEN) by default; --dev acts on the dev bot (DEV_BOT_TOKEN) instead.
 * Says which bot it is about to change (@name from getMe) before it changes anything.
 * While a webhook is set, getUpdates (pnpm bot) does not work for that bot.
 * Prints no token or secret. Needs the token, and for set APP_BASE_URL and TELEGRAM_WEBHOOK_SECRET.
 */
import { config } from "dotenv";

import { createBotApi } from "@/features/telegram/data/telegram-api";
import { readBotToken, readDevBotToken, readTelegramApiRoot, readWebhookSecret } from "@/features/telegram/data/telegram-env";

config({ quiet: true });

const WEBHOOK_PATH = "/api/telegram/webhook";
const ALLOWED_UPDATES = ["message", "callback_query"] as const;

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  if (command !== "info" && command !== "set" && command !== "delete") throw new Error("usage: pnpm telegram:webhook info|set|delete [--dev] [--drop-pending]");
  const dev = flags.includes("--dev");
  const dropPending = flags.includes("--drop-pending");
  const api = createBotApi(dev ? readDevBotToken() : readBotToken(), readTelegramApiRoot());
  const me = await api.getMe();
  console.log(`bot: @${me.username} (${dev ? "DEV_BOT_TOKEN" : "TELEGRAM_BOT_TOKEN"})`);

  if (command === "set") {
    const base = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
    if (!base || !base.startsWith("https://")) throw new Error("APP_BASE_URL must be the app's public https:// address");
    const secret = readWebhookSecret();
    if (!secret) throw new Error("TELEGRAM_WEBHOOK_SECRET is not set (1-256 characters: A-Z a-z 0-9 _ -)");
    const url = `${base}${WEBHOOK_PATH}`;
    await api.setWebhook(url, { secret_token: secret, allowed_updates: [...ALLOWED_UPDATES], drop_pending_updates: dropPending });
    console.log(`webhook set: ${url} (allowed: ${ALLOWED_UPDATES.join(", ")}${dropPending ? ", pending updates dropped" : ""})`);
  }
  if (command === "delete") {
    await api.deleteWebhook({ drop_pending_updates: dropPending });
    console.log(`webhook deleted${dropPending ? " (pending updates dropped)" : ""}`);
  }

  const info = await api.getWebhookInfo();
  console.log(
    JSON.stringify(
      {
        url: info.url || null,
        pending_update_count: info.pending_update_count,
        allowed_updates: info.allowed_updates ?? null,
        last_error_date: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
        last_error_message: info.last_error_message ?? null,
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  const e = error as { name?: string; message?: string; description?: string };
  const ours = /^[A-Z_]+ (is not set|must be)|^usage:/.test(e.message ?? "");
  // A Telegram refusal's description is Telegram's own text (no token in it); anything else: name only.
  console.error(ours ? `FAIL: ${e.message}` : e.description ? `FAIL: Telegram said: ${e.description}` : `FAIL: ${e.name ?? "Error"}`);
  process.exit(1);
});
