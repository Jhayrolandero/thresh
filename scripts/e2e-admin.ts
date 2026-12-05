/**
 * End-to-end check of the operator page in headless Chrome (the system Chrome, driven by
 * playwright-core), against a running dev server and the real database:
 *   1. the e2e keypair (.keys/e2e-member.json, which must be listed in ADMIN_WALLETS in the server's
 *      .env) logs in; /admin shows real rows: the Users table with this wallet, the activity feed with
 *      its login, the Watch loop with the test treasury, Setup as set / not set; the account menu and
 *      the sidebar offer Admin; no env value appears anywhere in the page
 *   2. a wallet row opens to its last actions
 *   3. "Check now" on the test treasury's row runs one tick for that treasury only
 *   4. a logged-in wallet that is not listed gets a real 404 on /admin and /admin/<anything>, and sees
 *      no Admin link; so does a logged-out visitor
 * "Check now" posts to Telegram and drafts votes, so it is limited to one devnet treasury (the e2e test
 * Squad's vault, E2E_SQUAD_MULTISIG) and the run REFUSES to start when that treasury has a Telegram group.
 * It watches that treasury if needed and removes it afterwards only if it made it. Removes the outsider
 * wallet's app_users and activity_events rows when done. Screenshots go to .qa/admin (or --shots=<dir>).
 * Exits 1 on any failure; prints error names only (never an env value).
 * Run: pnpm e2e:admin http://localhost:4200 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { neon } from "@neondatabase/serverless";
import { Keypair } from "@solana/web3.js";
import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

import { isAdminWallet } from "@/features/ops/domain/admin-wallets";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import * as schema from "@/features/treasury/data/db/schema";
import { activityEvents, appUsers } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { e2eSquad, logInAs } from "./e2e-wallet";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PAGE_TIMEOUT_MS = 90_000;
/** One tick for one treasury: reading it, and the rest of the 90 s a treasury is given. */
const TICK_TIMEOUT_MS = 150_000;
const SETTLE_MS = 700;
/** Env variables whose values must never reach the page. */
const SECRET_VARS = ["DATABASE_URL", "SESSION_SECRET", "CRON_SECRET", "COIN_GECKO_KEY", "TELEGRAM_BOT_TOKEN", "DEV_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "AI_PROXY_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "THRESH_PROPOSER_SECRET", "THRESH_MAINNET_PROPOSER_SECRET"];

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/admin";

function fail(message: string): never {
  throw new Error(message);
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(SETTLE_MS);
  mkdirSync(shotsDir, { recursive: true });
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot: ${path}`);
}

function database() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) fail("DATABASE_URL is not set");
  return drizzle(neon(url), { schema });
}

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:admin <dev server URL, e.g. http://localhost:4200> [--shots=<dir>]");
  const { multisig, vault, member } = e2eSquad();
  const memberWallet = member.publicKey.toBase58();
  if (!isAdminWallet(memberWallet, process.env.ADMIN_WALLETS)) fail("the e2e wallet (.keys/e2e-member.json) is not in ADMIN_WALLETS in .env: add its public address and restart the server");

  const db = database();
  const treasuries = new TreasuryRepository(db);
  // Check now posts to Telegram: refuse before anything is clicked when this treasury has a group.
  let testTreasury = await treasuries.get(vault, "devnet");
  const madeTreasury = testTreasury === null;
  if (!testTreasury) testTreasury = await treasuries.watch({ address: vault, network: "devnet", kind: "squads_vault", multisigAddress: multisig, label: "E2E admin test" });
  if (await new TelegramRepository(db).findByTreasury(testTreasury.id)) {
    if (madeTreasury) await treasuries.remove(vault, "devnet");
    fail("refusing to run: the test treasury is linked to a Telegram group, and Check now would post to it. Unlink it first.");
  }

  const outsider = Keypair.generate();
  const outsiderWallet = outsider.publicKey.toBase58();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  const pageErrors: string[] = [];
  try {
    await asOperator(browser, memberWallet, member, pageErrors, vault);
    await asOutsider(browser, outsider);
    await asVisitor(browser);
    if (pageErrors.length) fail(`page errors: ${pageErrors.join(", ")}`);
  } finally {
    await browser.close();
    await db.delete(activityEvents).where(eq(activityEvents.wallet, outsiderWallet));
    await db.delete(appUsers).where(eq(appUsers.wallet, outsiderWallet));
    console.log("cleanup: the outsider wallet's rows removed");
    if (madeTreasury) {
      await treasuries.remove(vault, "devnet");
      console.log("cleanup: the test treasury removed");
    }
  }
  console.log("e2e:admin passed");
}

async function asOperator(browser: Browser, wallet: string, member: Keypair, pageErrors: string[], vault: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.name));
  await logInAs(context, baseUrl!, member);
  const response = await page.goto(new URL("/admin", baseUrl).href, { waitUntil: "networkidle", timeout: PAGE_TIMEOUT_MS });
  if (response?.status() !== 200) fail(`operator: /admin answered ${response?.status()}`);
  await page.getByRole("heading", { name: "Admin", level: 1 }).waitFor({ timeout: PAGE_TIMEOUT_MS });
  await page.locator("[data-admin-users]").waitFor({ timeout: PAGE_TIMEOUT_MS });
  await page.locator("[data-setup-rows]").waitFor({ timeout: PAGE_TIMEOUT_MS });
  await page.waitForFunction(() => !document.querySelector("[aria-busy='true']"), undefined, { timeout: PAGE_TIMEOUT_MS });
  const unreadable = await page.locator("[data-unreadable]").count();
  if (unreadable > 0) fail(`operator: ${unreadable} section(s) said "Couldn't read this"`);
  console.log("ok  operator: /admin answered 200 and every section loaded");

  // Real rows.
  const row = page.locator(`[data-user-row="${wallet}"]`);
  await row.waitFor({ timeout: PAGE_TIMEOUT_MS });
  const logins = Number((await row.locator("td").nth(3).innerText()).trim());
  if (!(logins >= 1)) fail(`users: this wallet shows ${logins} logins`);
  const total = Number((await page.locator('[data-stat="Users total"]').innerText()).replace(/\D+/g, " ").trim().split(" ").pop());
  if (!(total >= 1)) fail("users: the total is not at least 1");
  console.log(`ok  users: ${total} total, this wallet ${shortenAddress(wallet)} with ${logins} logins`);
  await row.getByRole("button").click();
  const actions = page.locator(`[data-user-actions="${wallet}"]`);
  await actions.waitFor({ timeout: 10_000 });
  if (!(await actions.innerText()).includes("logged in")) fail("users: the opened row does not list the login");
  console.log("ok  users: the row opens to its last actions, with the login");
  await shot(page, "1-admin-top");

  // Search runs on the server: a piece of the address (any case) in the form, then one that matches nobody.
  const search = page.getByRole("search", { name: "Search users" });
  const piece = wallet.slice(4, 12).toLowerCase();
  await search.getByRole("searchbox").fill(piece);
  await search.getByRole("button", { name: "Search" }).click();
  await page.waitForURL((url) => url.searchParams.get("user") === piece, { timeout: PAGE_TIMEOUT_MS });
  await page.locator(`[data-user-row="${wallet}"]`).waitFor({ timeout: PAGE_TIMEOUT_MS });
  console.log("ok  users: a search by a piece of the wallet finds it (server-side, in the address)");
  await search.getByRole("searchbox").fill("0OIl0OIl");
  await search.getByRole("button", { name: "Search" }).click();
  await page.waitForURL((url) => url.searchParams.get("user") === "0OIl0OIl", { timeout: PAGE_TIMEOUT_MS });
  await page.getByText("No wallet matches that search.").waitFor({ timeout: PAGE_TIMEOUT_MS });
  console.log("ok  users: a search that matches nobody says so");
  await page.goto(new URL("/admin", baseUrl).href, { waitUntil: "networkidle", timeout: PAGE_TIMEOUT_MS });
  await page.locator(`[data-user-row="${wallet}"]`).waitFor({ timeout: PAGE_TIMEOUT_MS });

  const feed = await page.locator("[data-activity-feed]").innerText();
  if (!feed.includes("logged in") || !feed.includes(shortenAddress(wallet))) fail("activity: the feed has no login by this wallet");
  console.log("ok  activity: the feed lists the login");

  const watchRow = page.locator(`[data-watch-row="${vault}"]`);
  await watchRow.waitFor({ timeout: 10_000 });
  console.log("ok  watch loop: the test treasury is listed");

  // Setup: set / not set, and no value anywhere in the page.
  const adminVar = await page.locator('[data-setup-var="ADMIN_WALLETS"]').innerText();
  if (!/set/i.test(adminVar)) fail("setup: ADMIN_WALLETS is not shown as set");
  const html = await page.content();
  const leaked = SECRET_VARS.filter((name) => {
    const value = process.env[name]?.trim();
    return value && value.length >= 8 && html.includes(value);
  });
  if (leaked.length) fail(`setup: a value of ${leaked.join(", ")} is in the page`);
  console.log("ok  setup: variables shown as set / not set, no value in the page");

  // The Admin entries for an operator.
  await page.getByLabel(`Logged in as ${wallet}`).click();
  await page.getByRole("menuitem", { name: "Admin" }).waitFor({ timeout: 5000 });
  await shot(page, "2-account-menu");
  await page.keyboard.press("Escape");
  if (!(await page.getByRole("navigation", { name: "Treasuries" }).getByRole("link", { name: "Admin" }).count())) fail("operator: no Admin entry in the sidebar");
  console.log("ok  operator: Admin in the account menu and the sidebar");

  // Check now on one devnet treasury with no Telegram group.
  await watchRow.locator(`[data-check-row="${vault}"]`).click();
  const result = watchRow.locator("[data-admin-result]");
  await result.waitFor({ timeout: TICK_TIMEOUT_MS });
  const said = (await result.innerText()).trim();
  if ((await result.getAttribute("data-admin-result")) !== "ok" || !said.startsWith("Checked 1 treasury")) fail(`check now: it said "${said}"`);
  console.log(`ok  check now (one devnet treasury, no Telegram group): "${said}"`);
  await shot(page, "3-check-now");
  await context.close();
}

/** A logged-in wallet that is not in ADMIN_WALLETS: a real 404 and no Admin link. */
async function asOutsider(browser: Browser, outsider: Keypair) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await logInAs(context, baseUrl!, outsider);
  await expectNotFound(context, "non-admin");
  const page = await context.newPage();
  await page.goto(new URL("/", baseUrl).href, { waitUntil: "networkidle" });
  await page.getByLabel(`Logged in as ${outsider.publicKey.toBase58()}`).click();
  await page.getByRole("menuitem", { name: "Log out" }).waitFor({ timeout: 5000 });
  if (await page.getByRole("menuitem", { name: "Admin" }).count()) fail("non-admin: the account menu offers Admin");
  if (await page.getByRole("link", { name: "Admin", exact: true }).count()) fail("non-admin: a link to Admin is shown");
  console.log("ok  non-admin: no Admin link in the menu or the sidebar");
  await shot(page, "5-non-admin-no-link");
  await context.close();
}

async function asVisitor(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await expectNotFound(context, "logged out");
  await context.close();
}

/** /admin and a path under it answer 404, and the page is the app's own not-found page. */
async function expectNotFound(context: BrowserContext, who: string) {
  const page = await context.newPage();
  for (const path of ["/admin", "/admin/anything"]) {
    const response = await page.goto(new URL(path, baseUrl).href, { waitUntil: "networkidle" });
    if (response?.status() !== 404) fail(`${who}: ${path} answered ${response?.status()}, not 404`);
  }
  if (await page.getByRole("heading", { name: "Admin", level: 1 }).count()) fail(`${who}: the Admin page rendered`);
  console.log(`ok  ${who}: /admin and /admin/anything answer 404`);
  await shot(page, who === "non-admin" ? "4-non-admin-404" : "6-logged-out-404");
  await page.close();
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`);
  process.exit(1);
});
