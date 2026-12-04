/**
 * Checks the Telegram link flow against the real services: asks Telegram who
 * the bot is (getMe), makes a link code for a saved treasury and prints the
 * deep link and the /link fallback. Prints no token. The code is real and
 * lives 10 minutes: open the link, pick a group, and the running bot
 * (pnpm bot) answers there.
 * Run: pnpm telegram:check <treasury address> [--network=devnet]
 */
import { randomBytes } from "node:crypto";

import { config } from "dotenv";
import { Bot } from "grammy";

import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";
import { issueLinkCode } from "@/features/telegram/application/link-codes";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import { readBotToken, readBotUsername } from "@/features/telegram/data/telegram-env";
import { LINK_CODE_TTL_MS, linkCommand, startGroupLink } from "@/features/telegram/domain/link-code";

config({ quiet: true });

async function main() {
  const args = process.argv.slice(2);
  const address = args.find((a) => !a.startsWith("--"));
  if (!address || !isSolanaAddress(address)) throw new Error("usage: pnpm telegram:check <treasury address> [--network=devnet]");
  const networkArg = args.find((a) => a.startsWith("--network="))?.slice("--network=".length);

  const me = await new Bot(readBotToken()).api.getMe();
  console.log(`getMe: @${me.username} (id ${me.id})`);
  console.log(`  can_join_groups: ${me.can_join_groups}; can_read_all_group_messages: ${me.can_read_all_group_messages}`);
  if (me.username !== readBotUsername()) console.log(`  note: TELEGRAM_BOT_USERNAME is @${readBotUsername()}, so the link below points there`);

  const db = createServerDb();
  const treasuries = new TreasuryRepository(db);
  const saved = (await treasuries.listByAddress(address)).filter((t) => !networkArg || t.network === parseNetwork(networkArg));
  if (saved.length === 0) throw new Error("that treasury is not saved: watch it first (paste it on the home page)");
  if (saved.length > 1) throw new Error("that address is saved on mainnet and devnet: add --network=mainnet or --network=devnet");
  const [treasury] = saved;

  const issued = await issueLinkCode(
    { treasuries, telegram: new TelegramRepository(db), now: Date.now, random: (n) => randomBytes(n) },
    { address, network: treasury.network },
  );
  if (!issued) throw new Error("that treasury is not saved");
  console.log(`treasury: ${treasury.label ?? address} (${treasury.network})`);
  console.log(`link code: ${issued.code} (valid ${LINK_CODE_TTL_MS / 60000} minutes, one use)`);
  console.log(`deep link: ${startGroupLink(readBotUsername(), issued.code)}`);
  console.log(`or send in a group the bot is already in: ${linkCommand(issued.code)}`);
}

main().catch((error: unknown) => {
  const e = error as { name?: string; message?: string; description?: string };
  // Our own messages are safe to print; Telegram's description is too (it never holds the token). Anything else: name only.
  const ours = /^(usage:|that |TELEGRAM_|DATABASE_)/.test(e.message ?? "");
  console.error(`FAIL: ${ours ? e.message : e.description ?? e.name ?? "Error"}`);
  process.exit(1);
});
