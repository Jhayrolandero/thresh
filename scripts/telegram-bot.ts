/**
 * Runs the Telegram bot locally with long polling (no webhook yet). Logs
 * "polling as @<name>" once Telegram accepted the token. Prints no token or
 * raw error. Needs TELEGRAM_BOT_TOKEN, DATABASE_URL and the agent's env.
 * Only one process may poll a token: a second one gets a 409 from Telegram.
 * Run: pnpm bot
 */
import { config } from "dotenv";

import { createServerBot } from "@/features/telegram/presentation/server-bot";

config({ quiet: true });

async function main() {
  const bot = createServerBot();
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
    onStart: (info) => console.log(`polling as @${info.username}`),
  });
}

main().catch((error: unknown) => {
  const e = error as { name?: string; message?: string };
  // Our own config errors name env vars only; anything else: name only.
  const ours = /^[A-Z_]+ is not set$/.test(e.message ?? "");
  console.error(ours ? `FAIL: ${e.message}` : `FAIL: ${e.name ?? "Error"}`);
  process.exit(1);
});
