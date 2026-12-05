/**
 * End-to-end check of rules in headless Chrome (the system Chrome, driven by
 * playwright-core), against a running dev server and the real database:
 *   0. logs in as the member of the devnet test Squad (E2E_SQUAD_MULTISIG, a real signature
 *      with the e2e key): only a member may watch it or change its rules
 *   1. onboard the test Squad with a rule in the message: rule cards appear
 *      under Thresh's answer, the member's own rule first ("from your message")
 *   2. untick one starter card, "Start watching with N rules" -> /t/<address>
 *   3. the sidebar lists the treasury (current one highlighted)
 *   4. the Rules tab lists exactly the ticked rules, each with a status
 *   5. "+ Add a rule" in free text: a rule needing data Thresh doesn't read is
 *      explained, not saved; a supported one shows "I'll check that …", Save adds the row
 *   6. turn one rule off, delete another
 * Removes the test treasury (its rules go with it) before and after, so the real
 * database stays clean. Screenshots go to .qa/rules (or --shots=<dir>).
 * Exits 1 on any failure; prints error names only.
 * Run: pnpm e2e:rules http://localhost:3400 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/neon-http";
import { chromium, type Locator, type Page } from "playwright-core";

import * as schema from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

import { e2eSquad, logInAs } from "./e2e-wallet";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** Model + RPC + CoinGecko, then the holdings and 30-day transfers for the cards. */
const CARDS_TIMEOUT_MS = 120_000;
const PAGE_TIMEOUT_MS = 90_000;
const COMPILE_TIMEOUT_MS = 60_000;
const SETTLE_MS = 700;
const ADDED_RULE = "flag any payment over $50,000";
const UNSUPPORTED_RULE = "tell us when whales sell BONK";
const MESSAGE_RULE = "we care about any coin dropping 15% in a day";
/** The member's rule, as the check it must compile to (the model may write > or >=). */
const MESSAGE_PREVIEW = /^I'll check that every coin's 24h price change stays (at or )?above −15%\.$/;

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/rules";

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

function repository(): TreasuryRepository {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) fail("DATABASE_URL is not set");
  return new TreasuryRepository(drizzle(neon(url), { schema }));
}

const ruleTexts = (page: Page) => page.locator("[data-rule-row] [data-rule-text]").allInnerTexts();

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:rules <dev server URL, e.g. http://localhost:3400> [--shots=<dir>]");
  const repo = repository();
  await repo.remove(squad.vault, "devnet");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  const pageErrors: string[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
    await logInAs(context, baseUrl, squad.member);
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.name));
    const kept = await onboard(page);
    await sidebar(page);
    await rulesTab(page, kept);
    await addRule(page);
    await turnOff(page);
    await remove(page);
    if (pageErrors.length) fail(`page errors: ${pageErrors.join(", ")}`);
  } finally {
    await browser.close();
    const removed = await repo.remove(squad.vault, "devnet");
    console.log(`cleanup: test treasury ${removed ? "removed" : "was not saved"}`);
  }
  console.log("e2e:rules passed");
}

const squad = e2eSquad();

/** Home page -> the test Squad + a rule -> rule cards -> untick a starter -> Start watching. Returns the rules kept. */
async function onboard(page: Page): Promise<string[]> {
  await page.goto(new URL("/", baseUrl).href, { waitUntil: "networkidle" });
  const composer = page.getByLabel("Message Thresh");
  await composer.fill(`watch ${squad.multisig}, ${MESSAGE_RULE}`);
  await composer.press("Enter");
  const cards = page.locator("[data-rule-card]");
  await cards.first().waitFor({ timeout: CARDS_TIMEOUT_MS });
  const boxes = page.locator("[data-rule-card] [role=checkbox]");
  const count = await boxes.count();
  if (count < 3) fail(`onboard: ${count} rule cards, expected 3 or more`);
  const names = await Promise.all(Array.from({ length: count }, (_, i) => boxes.nth(i).getAttribute("aria-label")));
  const ticked = await Promise.all(Array.from({ length: count }, (_, i) => boxes.nth(i).getAttribute("aria-checked")));
  console.log(`ok  onboard: ${count} cards: ${names.map((n, i) => `${ticked[i] === "true" ? "[x]" : "[ ]"} ${n}`).join(" | ")}`);
  if (!(await page.getByText("Data by CoinGecko API", { exact: false }).count())) fail("onboard: no CoinGecko attribution");
  const own = cards.first();
  if ((await own.getAttribute("data-from-message")) === null) fail("onboard: the first card is not the member's own rule");
  if (ticked[0] !== "true") fail("onboard: the member's own rule is not ticked");
  const ownPreview = (await own.innerText()).split("\n").find((line) => line.startsWith("I'll check"));
  if (!ownPreview || !MESSAGE_PREVIEW.test(ownPreview)) fail(`onboard: own rule previews "${ownPreview ?? "nothing"}"`);
  console.log(`ok  onboard: own rule "${names[0]}" from your message: ${ownPreview}`);
  await shot(page, "1-onboard-rule-cards");

  const fromMessage = await cards.evaluateAll((els) => els.map((el) => el.hasAttribute("data-from-message")));
  const first = names.findIndex((_, i) => ticked[i] === "true" && !fromMessage[i]);
  if (first < 0) fail("onboard: no starter card is ticked");
  await boxes.nth(first).click();
  const kept = names.filter((n, i): n is string => n !== null && ticked[i] === "true" && i !== first);
  const start = page.getByRole("button", { name: `Start watching with ${kept.length} rule${kept.length === 1 ? "" : "s"}` });
  await start.waitFor({ timeout: 5000 });
  console.log(`ok  unticked "${names[first]}": ${await start.innerText()}`);
  await start.click();
  await page.waitForURL((url) => url.pathname === `/t/${squad.vault}`, { timeout: PAGE_TIMEOUT_MS });
  console.log(`ok  landed on ${new URL(page.url()).pathname}`);
  return kept;
}

async function sidebar(page: Page) {
  const link = page.getByRole("list", { name: "Your treasuries" }).locator('a[aria-current="page"]');
  await link.waitFor({ timeout: PAGE_TIMEOUT_MS });
  if ((await link.getAttribute("aria-current")) !== "page") fail("sidebar: the treasury is not highlighted");
  // The title streams in after the shell (it reads the label from the database).
  const heading = page.getByRole("heading", { level: 1 }).first();
  await page.waitForFunction(() => (document.querySelector("h1")?.textContent ?? "").trim().length > 0, undefined, { timeout: PAGE_TIMEOUT_MS });
  const title = await heading.innerText();
  if (!(await link.innerText()).includes(title)) fail(`header: title "${title}" is not the sidebar's name`);
  console.log(`ok  sidebar lists "${(await link.innerText()).replace(/\s+/g, " ")}"; header "${title}"`);
  await page.waitForFunction(() => document.querySelectorAll('[data-state="loading"]').length === 0, undefined, { timeout: PAGE_TIMEOUT_MS });
  await shot(page, "2-sidebar-with-treasury");
}

async function rulesTab(page: Page, kept: string[]) {
  await page.getByRole("link", { name: "Rules", exact: true }).click();
  await page.waitForURL((url) => url.pathname.endsWith("/rules"), { timeout: PAGE_TIMEOUT_MS });
  await page.locator("[data-rules-table]").waitFor({ timeout: PAGE_TIMEOUT_MS });
  const texts = await ruleTexts(page);
  if ([...texts].sort().join("|") !== [...kept].sort().join("|")) fail(`rules tab: rows ${JSON.stringify(texts)}, expected ${JSON.stringify(kept)}`);
  const statuses = await page.locator("[data-rule-row]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-rule-status")));
  if (statuses.some((s) => !["broken", "close", "ok", "unknown"].includes(s ?? ""))) fail(`rules tab: statuses ${statuses.join(", ")}`);
  console.log(`ok  rules tab: ${texts.map((t, i) => `${t} = ${statuses[i]}`).join(" | ")}`);
  await shot(page, "3-rules-tab-statuses");
}

async function addRule(page: Page) {
  const before = (await ruleTexts(page)).length;
  await page.getByRole("button", { name: "Add a rule" }).click();
  const words = page.getByLabel("New rule");
  const result = page.locator("[data-compile-status]");

  await words.fill(UNSUPPORTED_RULE);
  await page.getByRole("button", { name: "Check it" }).click();
  await result.waitFor({ timeout: COMPILE_TIMEOUT_MS });
  const unsupported = await result.getAttribute("data-compile-status");
  const reason = (await page.locator("[data-reason]").innerText().catch(() => "")).trim();
  if (unsupported !== "unsupported" || reason.length < 20) fail(`add: "${UNSUPPORTED_RULE}" gave ${unsupported}: "${reason}"`);
  if (await page.getByRole("button", { name: "Save" }).count()) fail("add: an unsupported rule can be saved");
  console.log(`ok  add: unsupported explained: ${reason}`);
  await page.getByRole("button", { name: "Edit" }).click();
  await result.waitFor({ state: "detached", timeout: 5000 });

  await words.fill(ADDED_RULE);
  await page.getByRole("button", { name: "Check it" }).click();
  await result.waitFor({ timeout: COMPILE_TIMEOUT_MS });
  const status = await result.getAttribute("data-compile-status");
  if (status !== "compiled") fail(`add: Thresh did not compile "${ADDED_RULE}" (${status}: ${await result.innerText()})`);
  const preview = await page.locator("[data-preview]").innerText();
  if (!/^I'll check that no payment out in the last 24h is over \$50,000\.$/.test(preview)) fail(`add: preview "${preview}"`);
  console.log(`ok  add: ${preview}`);
  await shot(page, "4-add-rule-form");
  await page.getByRole("button", { name: "Save" }).click();
  await waitForRows(page, before + 1);
  if (!(await ruleTexts(page)).includes(ADDED_RULE)) fail("add: the new rule is not listed");
  console.log("ok  add: saved and listed");
}

async function turnOff(page: Page) {
  const row = page.locator("[data-rule-row]").filter({ hasText: ADDED_RULE });
  await openMenu(row);
  await page.getByRole("menuitem", { name: "Pause" }).click();
  await page.waitForFunction(
    (text) => [...document.querySelectorAll("[data-rule-row]")].some((r) => r.textContent?.includes(text) && r.getAttribute("data-rule-status") === "off"),
    ADDED_RULE,
    { timeout: PAGE_TIMEOUT_MS },
  );
  console.log("ok  turned a rule off");
}

async function remove(page: Page) {
  const before = (await ruleTexts(page)).length;
  const row = page.locator("[data-rule-row]").first();
  const text = await row.locator("[data-rule-text]").innerText();
  await openMenu(row);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await waitForRows(page, before - 1);
  if ((await ruleTexts(page)).includes(text)) fail(`delete: "${text}" is still listed`);
  console.log(`ok  deleted "${text}"`);
}

async function openMenu(row: Locator) {
  await row.getByRole("button", { name: /^Actions for / }).click();
}

async function waitForRows(page: Page, n: number) {
  await page.waitForFunction((want) => document.querySelectorAll("[data-rule-row]").length === want, n, { timeout: PAGE_TIMEOUT_MS });
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`);
  process.exit(1);
});
