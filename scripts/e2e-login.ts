/**
 * End-to-end check of wallet login and edit rights in headless Chrome (the system Chrome, driven
 * by playwright-core), against a running dev server, the real database and devnet:
 *   1. logged out, "find my squads": Thresh says to connect, with the Connect button inline
 *   2. that button opens the Connect wallet dialog; picking the test wallet moves to "Sign in with
 *      E2E Wallet" (waiting for the signature). The wallet declines first: the error shows, Back
 *      returns to the list; picked again and declined again, then Try again signs the sign-in
 *      message for real (ed25519, the e2e member key from .keys/e2e-member.json) and logs in
 *   3. the question runs again: Thresh finds the Squads the wallet is a member of and shows the
 *      card for the devnet test Squad (E2E_SQUAD_MULTISIG, made by pnpm e2e:squad-setup)
 *   4. "Check this Squad" checks it like a pasted address; Watch opens its dashboard, listed
 *      under "Your treasuries"
 *   5. Rules tab: adds a rule and pauses it (a member may)
 *   6. logs in as a freshly generated non-member without reloading: the stale Resume control
 *      is refused by the server ("Log in with a member wallet to change this treasury.")
 *   7. after a reload the edit controls are gone and the locked note shows
 * Never drafts a vote (devnet only, no draft_vote). Removes the test treasury before and after.
 * Screenshots go to .qa/login (or --shots=<dir>). Exits 1 on any failure; prints error names only.
 * Run: pnpm e2e:login http://localhost:4100 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { neon } from "@neondatabase/serverless";
import { Keypair } from "@solana/web3.js";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/neon-http";
import { chromium, type Page } from "playwright-core";

import { EDIT_REFUSED_LINE } from "@/features/auth/domain/edit-rights";
import { SQUADS_FOUND_LINE, SQUADS_LOGIN_LINE } from "@/features/agent/domain/member-squads";
import * as schema from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

import { TEST_WALLET_NAME, e2eSquad, installTestWallet, logInAs, type TestWallet } from "./e2e-wallet";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** Both networks' member scans on the public RPCs (about 30 s each, in parallel) plus the model. */
const SQUADS_TIMEOUT_MS = 150_000;
const CHECK_TIMEOUT_MS = 120_000;
const PAGE_TIMEOUT_MS = 90_000;
const COMPILE_TIMEOUT_MS = 60_000;
const SETTLE_MS = 700;
const ADDED_RULE = "flag any payment over $50,000";

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/login";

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

const composer = (page: Page) => page.getByLabel("Message Thresh");
const answers = (page: Page) => page.locator("[data-answer]");
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

async function waitForReply(page: Page, timeout: number) {
  await page.waitForFunction(() => !document.querySelector("form[aria-busy]"), undefined, { timeout });
}

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:login <dev server URL, e.g. http://localhost:4100> [--shots=<dir>]");
  const { multisig, vault, member } = e2eSquad();
  const outsider = Keypair.generate();
  const repo = repository();
  const cleanup = async () => (await repo.remove(vault, "devnet")) || (await repo.remove(multisig, "devnet"));
  await cleanup();

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  const pageErrors: string[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
    const wallet: TestWallet = { current: member };
    await installTestWallet(context, wallet);
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.name));

    await loggedOutAsk(page);
    await connect(page, wallet);
    await squadCard(page, multisig);
    await watch(page, multisig);
    await editRule(page);
    await refusedAfterSwitch(page, async () => {
      wallet.current = outsider;
      await logInAs(context, baseUrl, outsider);
    });
    await lockedAfterReload(page, outsider.publicKey.toBase58());
    if (pageErrors.length) fail(`page errors: ${pageErrors.join(", ")}`);
  } finally {
    await browser.close();
    console.log(`cleanup: test treasury ${(await cleanup()) ? "removed" : "was not saved"}`);
  }
  console.log("e2e:login passed");
}

/** Logged out: Thresh asks for a wallet, with the Connect button in its reply. */
async function loggedOutAsk(page: Page) {
  await page.goto(new URL("/", baseUrl).href, { waitUntil: "networkidle" });
  if (!(await page.getByRole("button", { name: "Connect wallet" }).count())) fail("logged out: no Connect wallet in the header");
  await composer(page).fill("find my squads");
  await composer(page).press("Enter");
  await answers(page).first().waitFor({ timeout: CHECK_TIMEOUT_MS });
  await waitForReply(page, CHECK_TIMEOUT_MS);
  const text = (await answers(page).first().innerText()).trim();
  if (text !== SQUADS_LOGIN_LINE) fail(`logged out: Thresh said "${text}"`);
  console.log(`ok  logged out: "${text}" with Connect inline`);
  await shot(page, "1-logged-out-connect");
}

/** The inline Connect opens the dialog; the wallet declines (Back, then Try again), then signs the sign-in message. */
async function connect(page: Page, wallet: TestWallet) {
  const address = wallet.current.publicKey.toBase58();
  const inline = answers(page).first().locator("xpath=..").getByRole("button", { name: "Connect wallet" });
  await inline.click();
  const choose = page.getByRole("dialog", { name: "Connect a wallet" });
  const sign = page.getByRole("dialog", { name: "Sign a message" });
  const option = choose.getByRole("radio", { name: new RegExp(TEST_WALLET_NAME) });
  await option.waitFor({ timeout: 10_000 });
  await shot(page, "2-connect-dialog");

  wallet.decline = true;
  wallet.signDelayMs = 2500;
  await option.click();
  await sign.getByText("Waiting for your signature.").waitFor({ timeout: 5000 });
  const heading = (await sign.getByRole("heading").innerText()).trim();
  if (heading !== `Sign in with ${TEST_WALLET_NAME}`) fail(`sign: the heading is "${heading}"`);
  await shot(page, "2b-waiting-for-signature");
  const error = sign.locator("[data-login-error]");
  await error.waitFor({ timeout: 10_000 });
  console.log(`ok  declined: "${(await error.innerText()).trim()}"`);
  await shot(page, "2c-declined");
  await sign.getByRole("button", { name: "Back" }).click();
  await option.waitFor({ timeout: 5000 });
  console.log("ok  Back returns to the wallet list");

  wallet.signDelayMs = 0;
  await option.click();
  await sign.locator("[data-login-error]").waitFor({ timeout: 10_000 });
  wallet.decline = false;
  await sign.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 30_000 });
  const chip = page.getByLabel(`Logged in as ${address}`);
  await chip.waitFor({ timeout: PAGE_TIMEOUT_MS });
  console.log(`ok  logged in with a real signature as ${short(address)}`);
}

/** After login the question runs again: the devnet test Squad's card shows. */
async function squadCard(page: Page, multisig: string) {
  const card = page.getByRole("radiogroup", { name: "Your Squads" }).locator(`[data-multisig="${multisig}"]`);
  await card.waitFor({ timeout: SQUADS_TIMEOUT_MS });
  await waitForReply(page, SQUADS_TIMEOUT_MS);
  const said = (await answers(page).last().innerText()).trim();
  if (!said.startsWith(SQUADS_FOUND_LINE)) fail(`squads: Thresh said "${said}"`);
  const text = (await card.innerText()).replace(/\s+/g, " ");
  if (!/devnet/i.test(text) || !/1 of 1/.test(text) || !/votes/i.test(text)) fail(`squads: the card reads "${text}"`);
  console.log(`ok  squads: "${said.split("\n")[0]}" card: "${text}"`);
  await shot(page, "3-your-squads");
  await card.click();
  await page.getByRole("button", { name: "Check this Squad" }).click();
}

/** "Check this Squad" checks it like a pasted address; a member gets Watch. */
async function watch(page: Page, multisig: string) {
  const button = page.getByRole("button", { name: /^(Watch this treasury|Start watching)/ }).last();
  await button.waitFor({ timeout: CHECK_TIMEOUT_MS });
  await waitForReply(page, CHECK_TIMEOUT_MS);
  if (!(await page.getByText(multisig, { exact: false }).count())) fail("check: the Squad's address was not sent");
  await shot(page, "4-member-can-watch");
  await page.getByRole("button", { name: "Watch this treasury" }).last().click();
  await page.waitForURL((url) => url.pathname.startsWith("/t/"), { timeout: PAGE_TIMEOUT_MS });
  const mine = page.getByRole("list", { name: "Your treasuries" }).getByRole("link");
  await mine.first().waitFor({ timeout: PAGE_TIMEOUT_MS });
  console.log(`ok  watched: ${new URL(page.url()).pathname}, listed under Your treasuries`);
  await shot(page, "5-dashboard-your-treasuries");
}

const ruleRow = (page: Page) => page.locator("[data-rule-row]").filter({ hasText: ADDED_RULE });

/** A member adds a rule and pauses it. */
async function editRule(page: Page) {
  await page.getByRole("link", { name: "Rules", exact: true }).click();
  await page.waitForURL((url) => url.pathname.endsWith("/rules"), { timeout: PAGE_TIMEOUT_MS });
  await page.getByRole("button", { name: "Add a rule" }).click();
  await page.getByLabel("New rule").fill(ADDED_RULE);
  await page.getByRole("button", { name: "Check it" }).click();
  const result = page.locator("[data-compile-status]");
  await result.waitFor({ timeout: COMPILE_TIMEOUT_MS });
  if ((await result.getAttribute("data-compile-status")) !== "compiled") fail(`edit: "${ADDED_RULE}" did not compile`);
  await page.getByRole("button", { name: "Save" }).click();
  await ruleRow(page).waitFor({ timeout: PAGE_TIMEOUT_MS });
  await ruleRow(page).getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Pause" }).click();
  await page.waitForFunction(
    (text) => [...document.querySelectorAll("[data-rule-row]")].some((r) => r.textContent?.includes(text) && r.getAttribute("data-rule-status") === "off"),
    ADDED_RULE,
    { timeout: PAGE_TIMEOUT_MS },
  );
  console.log("ok  member: added a rule and paused it");
  await shot(page, "6-member-edited-rule");
}

/** Logged in as someone else with the member's controls still on screen: the server refuses. */
async function refusedAfterSwitch(page: Page, switchWallet: () => Promise<void>) {
  await switchWallet();
  await ruleRow(page).getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Resume" }).click();
  const alert = ruleRow(page).getByRole("alert");
  await alert.waitFor({ timeout: PAGE_TIMEOUT_MS });
  const said = (await alert.innerText()).trim();
  if (said !== EDIT_REFUSED_LINE) fail(`non-member: the action said "${said}"`);
  if ((await ruleRow(page).getAttribute("data-rule-status")) !== "off") fail("non-member: the rule changed");
  console.log(`ok  non-member refused by the server: "${said}"`);
  await shot(page, "7-non-member-refused");
}

/** After a reload the non-member sees no edit controls, only the locked note. */
async function lockedAfterReload(page: Page, outsider: string) {
  await page.reload({ waitUntil: "networkidle" });
  await page.getByLabel(`Logged in as ${outsider}`).waitFor({ timeout: PAGE_TIMEOUT_MS });
  await page.locator("[data-rules-table]").waitFor({ timeout: PAGE_TIMEOUT_MS });
  await page.locator("[data-edit-locked]").first().waitFor({ timeout: PAGE_TIMEOUT_MS });
  if (await page.getByRole("button", { name: "Add a rule" }).count()) fail("non-member: Add a rule is shown");
  if (await page.getByRole("button", { name: /^Actions for / }).count()) fail("non-member: row actions are shown");
  if (await page.getByRole("list", { name: "Your treasuries" }).count()) fail("non-member: the treasury is listed as theirs");
  console.log("ok  non-member after reload: no edit controls, locked note shown");
  await shot(page, "8-non-member-locked");
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`);
  process.exit(1);
});
