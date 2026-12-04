/**
 * End-to-end check of the Telegram banner on the Alerts tab in headless
 * Chrome, against a running server and the real database. It uses the real
 * link flow with a fake Telegram: the page issues a code, the message handler
 * (the bot's own) receives "/link <code>" from a made-up group, and the page
 * flips to "Linked to ...". Then Unlink takes it back. Asserts:
 *   - unlinked: the deep link and the /link command carry the same live code,
 *     the countdown reads m:ss and "one use", Copy works
 *   - linked: the group's name and an Unlink button
 *   - unlinked after Unlink, with a fresh code; an unwatched treasury says so
 * Screenshots go to .qa/telegram (or --shots=<dir>). Cleans up its own rows.
 * Needs DATABASE_URL and the migrated tables (pnpm db:migrate).
 * Run: pnpm e2e:telegram http://localhost:3500 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { chromium, type Page } from "playwright-core";

import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { linkCodes } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { JITO_VAULT } from "@/features/treasury/domain/public-treasuries";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BOT = { id: 9208483264, username: "thresh_treasury_bot" };
/** A made-up supergroup: the fake Telegram below never sends anywhere. */
const FIXTURE_CHAT = { id: -1009999999991, title: "Studio team (fixture)" };
/** USDC's mint: a real address nobody watches. */
const UNWATCHED = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** The banner's own poll runs every 4 seconds. */
const LINKED_TIMEOUT_MS = 20_000;
const BANNER_TIMEOUT_MS = 30_000;

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/telegram";

const banner = (page: Page, state: string) => page.locator(`[data-testid="telegram-banner"][data-state="${state}"]`);

async function shot(page: Page, name: string): Promise<string> {
  mkdirSync(shotsDir, { recursive: true });
  await page.waitForTimeout(800); // lets the entry settle
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot: ${path}`);
  return path;
}

async function main() {
  if (!baseUrl) throw new Error("usage: pnpm e2e:telegram <server URL, e.g. http://localhost:3500> [--shots=<dir>]");
  const db = createServerDb();
  const treasuries = new TreasuryRepository(db);
  const telegram = new TelegramRepository(db);
  const problems: string[] = [];
  const fail = (message: string) => {
    problems.push(message);
    console.log(`  FAIL ${message}`);
  };

  const existing = await treasuries.get(JITO_VAULT, "mainnet");
  const treasury = existing ?? (await treasuries.watch({ address: JITO_VAULT, network: "mainnet", kind: "wallet", label: "Jito Foundation (fixture)" }));
  await telegram.unlink(treasury.id);

  // The bot's own handler, with a fake Telegram: what it would send is kept here.
  const sent: string[] = [];
  const handle = createMessageHandler({
    bot: BOT,
    api: { sendMessage: async (_chat, text) => void sent.push(text), sendTyping: async () => {} },
    telegram,
    treasuries,
    ask: async () => "unused",
    limiter: createChatLimiter({ now: Date.now }),
    now: Date.now,
  });

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message.split("\n")[0]));
    page.on("console", (message) => {
      if (message.type() === "error") pageErrors.push(`console: ${message.text().split("\n")[0].slice(0, 160)}`);
    });

    console.log("unlinked");
    await page.goto(new URL(`/t/${JITO_VAULT}/alerts`, baseUrl).href, { waitUntil: "domcontentloaded" });
    await banner(page, "ready").waitFor({ timeout: BANNER_TIMEOUT_MS });
    const command = (await page.getByTestId("link-code").innerText()).trim();
    const code = command.replace("/link ", "");
    if (!/^\/link [A-Z0-9]{4}-\d{4}$/.test(command)) fail(`the fallback is "${command}", not "/link XXXX-0000"`);
    const href = (await page.getByTestId("add-to-telegram").getAttribute("href")) ?? "";
    if (href !== `https://t.me/thresh_treasury_bot?startgroup=${code}`) fail(`the deep link is "${href}", not the bot's startgroup link with ${code}`);
    const countdown = (await page.getByTestId("link-countdown").innerText()).trim();
    const match = /^(\d{1,2}):(\d\d) · one use$/.exec(countdown);
    const seconds = match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
    // Ten minutes from issue; a slow page load may have used up a little of it.
    if (!match) fail(`the countdown reads "${countdown}"`);
    else if (seconds > 600 || seconds < 540) fail(`the countdown starts at ${countdown}, expected 10:00 down to 9:00`);
    console.log(`  fallback ${command}; countdown ${countdown}; deep link ok`);
    await page.getByTestId("telegram-banner").getByRole("button", { name: "Copy", exact: true }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    if (copied !== command) fail(`Copy put "${copied}" on the clipboard`);
    await shot(page, "alerts-unlinked");

    console.log("a group sends the code");
    await handle({ chatId: FIXTURE_CHAT.id, chatKind: "supergroup", chatTitle: FIXTURE_CHAT.title, messageId: 1, text: command, entities: [] });
    if (!sent[0]?.startsWith("Linked to ")) fail(`the bot answered "${sent[0] ?? "nothing"}"`);
    console.log(`  bot said: ${sent[0]}`);
    await handle({ chatId: FIXTURE_CHAT.id, chatKind: "supergroup", chatTitle: FIXTURE_CHAT.title, messageId: 2, text: command, entities: [] });
    if (sent[1] === undefined || sent[1].startsWith("Linked")) fail("the same code worked twice");

    console.log("linked");
    await banner(page, "linked").waitFor({ timeout: LINKED_TIMEOUT_MS });
    const title = (await page.getByTestId("linked-title").innerText()).trim();
    if (title !== `Linked to ${FIXTURE_CHAT.title}`) fail(`the linked title reads "${title}"`);
    if (!(await page.getByTestId("unlink-telegram").count())) fail("no Unlink button");
    await shot(page, "alerts-linked");

    console.log("unlink");
    await page.getByTestId("unlink-telegram").click();
    await banner(page, "ready").waitFor({ timeout: BANNER_TIMEOUT_MS });
    const fresh = (await page.getByTestId("link-code").innerText()).trim();
    if (fresh === command) fail("a used code was shown again after Unlink");
    if (await telegram.findByTreasury(treasury.id)) fail("the link is still in the database after Unlink");

    console.log("unwatched treasury");
    await page.goto(new URL(`/t/${UNWATCHED}/alerts`, baseUrl).href, { waitUntil: "domcontentloaded" });
    await banner(page, "unwatched").waitFor({ timeout: BANNER_TIMEOUT_MS });
    console.log(`  ${(await banner(page, "unwatched").innerText()).replace(/\s+/g, " ")}`);
    await shot(page, "alerts-unwatched");

    if (await page.locator("[data-nextjs-dialog-content], [data-nextjs-dialog-body], [data-nextjs-dialog-overlay], nextjs-portal [role=dialog]").count()) {
      fail("a Next error overlay is showing");
    }
    if (pageErrors.length) fail(`page errors: ${pageErrors.join(" | ")}`);
    await context.close();
  } finally {
    await browser.close();
    // Leave the database as found: no fixture link, no leftover codes, no fixture treasury.
    await telegram.unlink(treasury.id);
    await db.delete(linkCodes).where(eq(linkCodes.treasuryId, treasury.id));
    if (!existing) await treasuries.remove(JITO_VAULT, "mainnet");
  }
  if (problems.length) throw new Error(`\n  ${problems.join("\n  ")}`);
  console.log("e2e:telegram passed");
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
