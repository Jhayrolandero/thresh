/**
 * End-to-end check of treasury names in headless Chrome (the system Chrome, driven by
 * playwright-core), against a running dev server and the real database:
 *   0. logged out, the name is plain text: renaming is a change, only a member may
 *   1. logged in as the member of the devnet test Squad (E2E_SQUAD_MULTISIG, a real signature with the
 *      e2e key), its vault is listed under "Your treasuries" and the header name is a button
 *   2. click the header name, type a new one, Enter: header and sidebar show it, and it survives a reload
 *   3. Esc cancels; an empty name is refused with a message and nothing is saved
 * Finally restores the treasury: its old label, or removed when this run had to watch it.
 * Screenshots go to .qa/names (or --shots=<dir>). Exits 1 on any failure; prints error names only.
 * Run: pnpm e2e:names http://localhost:4000 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/neon-http";
import { chromium, type Page } from "playwright-core";

import * as schema from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { defaultLabel } from "@/features/treasury/domain/treasury-label";

import { e2eSquad, logInAs } from "./e2e-wallet";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PAGE_TIMEOUT_MS = 60_000;
const SETTLE_MS = 600;
const NEW_NAME = "Ops Squad (e2e)";

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/names";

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

const title = (page: Page) => page.getByRole("heading", { level: 1 }).first();
const sidebarLink = (page: Page, name: string | RegExp) => page.getByRole("list", { name: "Your treasuries" }).getByRole("link", { name });
const { vault, member } = e2eSquad();
const treasuryUrl = () => new URL(`/t/${vault}?network=devnet`, baseUrl).href;

async function open(page: Page) {
  await page.goto(treasuryUrl(), { waitUntil: "domcontentloaded" });
  await title(page).getByRole("button").waitFor({ timeout: PAGE_TIMEOUT_MS });
}

/** Logged out: the name shows, but it is not a button. */
async function loggedOut(page: Page) {
  await page.goto(treasuryUrl(), { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (document.querySelector("h1")?.textContent ?? "").trim().length > 0, undefined, { timeout: PAGE_TIMEOUT_MS });
  await page.waitForTimeout(1500);
  if (await title(page).getByRole("button").count()) fail("logged out: the name can be edited");
  console.log(`ok  logged out: "${await title(page).innerText()}" is not editable`);
}

async function run(page: Page) {
  // 1. Logged in as a member: the name is a button, the treasury is listed as theirs.
  await open(page);
  const initial = await title(page).innerText();
  await sidebarLink(page, /./).first().waitFor({ timeout: PAGE_TIMEOUT_MS });
  console.log(`ok  header shows "${initial}"; listed under Your treasuries`);
  await shot(page, "1-default-name");

  // 2. Rename in place.
  await title(page).getByRole("button").click();
  const input = page.getByRole("textbox", { name: "Treasury name" });
  await input.waitFor({ timeout: 5000 });
  if ((await input.inputValue()) !== initial) fail("the field does not start with the current name");
  await shot(page, "2-editing");
  await input.fill(NEW_NAME);
  await page.keyboard.press("Enter");
  await page.waitForFunction((name) => document.querySelector("h1")?.textContent?.trim() === name, NEW_NAME, { timeout: PAGE_TIMEOUT_MS });
  await sidebarLink(page, new RegExp(NEW_NAME.replace(/[()]/g, "\\$&"))).waitFor({ timeout: PAGE_TIMEOUT_MS });
  console.log(`ok  header and sidebar show "${NEW_NAME}"`);
  await shot(page, "3-renamed");
  await page.reload({ waitUntil: "domcontentloaded" });
  await title(page).getByRole("button").waitFor({ timeout: PAGE_TIMEOUT_MS });
  if ((await title(page).innerText()) !== NEW_NAME) fail("the new name did not survive a reload");
  console.log("ok  the name survives a reload");

  // 3. Esc cancels; an empty name is refused.
  await title(page).getByRole("button").click();
  await input.fill("Should not be saved");
  await page.keyboard.press("Escape");
  if ((await title(page).innerText()) !== NEW_NAME) fail("Esc did not cancel the edit");
  console.log("ok  Esc cancels");
  await title(page).getByRole("button").click();
  await input.fill("   ");
  await page.keyboard.press("Enter");
  await title(page).getByRole("alert").waitFor({ timeout: 5000 });
  await shot(page, "4-empty-refused");
  await page.keyboard.press("Escape");
  if ((await title(page).innerText()) !== NEW_NAME) fail("an empty name changed the title");
  console.log("ok  an empty name is refused");
}

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:names <server URL, e.g. http://localhost:4000> [--shots=<dir>]");
  const url = process.env.DATABASE_URL?.trim();
  if (!url) fail("DATABASE_URL is not set");
  const repo = new TreasuryRepository(drizzle(neon(url), { schema }));
  const { multisig } = e2eSquad();
  const before = await repo.get(vault, "devnet");
  if (!before) await repo.watch({ address: vault, network: "devnet", kind: "squads_vault", multisigAddress: multisig, label: defaultLabel(vault) });

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await context.newPage();
    await loggedOut(page);
    await logInAs(context, baseUrl, member);
    await run(page);
    await context.close();
  } finally {
    await browser.close();
    // Restore: the old label, or the row removed when this run created it.
    if (before) await repo.setLabel(vault, "devnet", before.label ?? defaultLabel(vault));
    else await repo.remove(vault, "devnet");
    console.log(before ? `restored label "${before.label}"` : "removed the test treasury");
  }
  console.log("e2e:names passed");
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
