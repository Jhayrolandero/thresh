/**
 * End-to-end check of the home page chat with Thresh in headless Chrome (the
 * system Chrome, driven by playwright-core), against a running dev server.
 *   1. idle: the public-treasury cards show live numbers, a chip fills the composer without sending
 *   2. a question typed with Shift+Enter (a new line, not a send), then Enter: the answer streams, no Watch
 *   3. junk text stays on / with a reply and no Watch
 *   4. the Pyth ops address as a follow-up, logged out (anyone may watch, user 2026-12-05):
 *      "Watch this treasury" (focused) -> Enter -> saved with no rules (listed in the sidebar),
 *      /t/<address>, and saved as the vault of Pyth's Squad (the known link, checked on chain);
 *      no rule cards, the "log in to add rules" line instead
 *   5. logged in as the member of the devnet test Squad (E2E_SQUAD_MULTISIG, a real signature
 *      with the e2e key), its VAULT address pasted: traced back to its multisig, so the member
 *      gets the rule cards; Watch (focused) -> Enter -> saved as that Squad's vault, listed under
 *      "Your treasuries", /t/<vault>
 *   6. clicking a public-treasury card (logged out) sends it and offers Watch
 * With --offline (against a server whose AI proxy is unreachable): a question gets
 * "Thresh is offline right now, try again in a moment." and no Watch.
 * Steps 4 and 5 write to the real database: it refuses to run when the Pyth ops vault is already
 * watched (it would delete it), and removes Pyth and the test Squad's treasury at the end.
 * Exits 1 on any failure.
 * Run: pnpm e2e:onboard http://localhost:3200 [--shots=<dir>] [--offline]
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
import { RULES_LOCKED_LINE } from "@/features/auth/domain/edit-rights";
import { PYTH_OPS_VAULT, knownMultisigOf } from "@/features/treasury/domain/public-treasuries";

import { e2eSquad, logInAs } from "./e2e-wallet";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** Model + RPC + CoinGecko, or the 20s fallback: generous but bounded. */
const ANSWER_TIMEOUT_MS = 60_000;
/** Lets the 500ms entry fade finish, so shots show the settled state. */
const SETTLE_MS = 700;
const OFFLINE_LINE = "Thresh is offline right now, try again in a moment.";

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length);
const offline = args.includes("--offline");

async function shot(page: Page, name: string, { settle = true } = {}) {
  if (!shotsDir) return;
  if (settle) await page.waitForTimeout(SETTLE_MS);
  mkdirSync(shotsDir, { recursive: true });
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot: ${path}`);
}

function fail(message: string): never {
  throw new Error(message);
}

const composer = (page: Page) => page.getByLabel("Message Thresh");
const answers = (page: Page) => page.locator("[data-answer]");
const watchLink = (page: Page) => page.getByRole("button", { name: "Watch this treasury" });

function repository(): TreasuryRepository {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) fail("DATABASE_URL is not set");
  return new TreasuryRepository(drizzle(neon(url), { schema }));
}

/** Waits for the next answer (one more than `before`) and for the reply to finish; returns its text. Notes how many distinct states streamed in. */
async function nextAnswer(page: Page, before: number): Promise<{ text: string; states: number; firstLength: number }> {
  const seen = new Set<string>();
  const deadline = Date.now() + ANSWER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const all = answers(page);
    if ((await all.count()) > before) {
      seen.add((await all.nth(before).innerText()).trim());
      if (!(await page.locator("form[aria-busy]").count())) break;
    }
    await page.waitForTimeout(40);
  }
  const text = [...seen].at(-1);
  if (!text) fail("no answer arrived in time");
  if (await page.locator("form[aria-busy]").count()) fail("the reply never finished");
  return { text, states: seen.size, firstLength: [...seen][0]!.length };
}

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:onboard <dev server URL, e.g. http://localhost:3200> [--shots=<dir>] [--offline]");
  const repo = offline ? null : repository();
  const squad = offline ? null : e2eSquad();
  if (repo && (await repo.get(PYTH_OPS_VAULT, "mainnet"))) {
    fail("the Pyth ops vault is already watched in this database; this check would delete it. Remove it first.");
  }
  if (repo && squad) await repo.remove(squad.vault, "devnet");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await page.goto(new URL("/", baseUrl).href, { waitUntil: "networkidle" });
    await composer(page).waitFor();
    if (offline) {
      await runOffline(page);
      console.log("e2e:onboard (offline) passed");
      return;
    }
    await idle(page);
    await question(page);
    await junk(page);
    await addressFollowUp(page, repo!);
    await memberWatches(page, squad!, repo!);
    await cardClick(await browser.newPage({ viewport: { width: 1280, height: 1000 } }));
  } finally {
    await browser.close();
    if (repo && squad) {
      const removed = (await repo.remove(PYTH_OPS_VAULT, "mainnet")) && (await repo.remove(squad.vault, "devnet"));
      console.log(`cleanup: watched treasury ${removed ? "removed" : "was not saved"}`);
    }
  }
  console.log("e2e:onboard passed");
}

/** The home page before anything is sent: HFHome. */
async function idle(page: Page) {
  const heading = await page.getByRole("heading", { level: 1 }).innerText();
  if (heading !== "Which treasury should I watch?") fail(`idle: heading is "${heading}"`);
  if (!(await page.getByText("Enter to send · Shift+Enter for a new line").count())) fail("idle: no helper line");
  // The numbers are live: a dollar figure on the cards and the time they were read.
  const cards = page.getByRole("region", { name: "Public treasuries" });
  await cards.getByText(/Prices as of \d\d:\d\d UTC/).waitFor({ timeout: 20_000 });
  const text = await cards.innerText();
  if (!/\$\d/.test(text) || !/coins?\s*\d+/i.test(text)) fail("idle: the cards show no live numbers");
  if (!text.includes("Data by CoinGecko API")) fail("idle: no CoinGecko attribution beside the numbers");
  console.log(`ok  idle: cards live ("${text.replace(/\s+/g, " ").slice(0, 120)}…")`);
  await shot(page, "1-idle");

  // A chip fills the composer and does not send it.
  await page.getByRole("button", { name: "Set a rule" }).click();
  const filled = await composer(page).inputValue();
  if (!filled.includes("SOL drops 20%")) fail(`idle: the chip filled "${filled}"`);
  await page.waitForTimeout(400);
  if ((await answers(page).count()) || (await page.locator("li[data-status]").count())) fail("idle: a chip sent the message");
  await composer(page).fill("");
  console.log("ok  idle: a chip fills the composer and does not send");
}

async function question(page: Page) {
  const box = composer(page);
  await box.fill("what is a Squads multisig?");
  await box.press("Shift+Enter");
  await box.pressSequentially("explain it in two sentences");
  if ((await box.inputValue()) !== "what is a Squads multisig?\nexplain it in two sentences") fail("question: Shift+Enter did not add a new line");
  if (await answers(page).count()) fail("question: Shift+Enter sent the message");
  const before = await answers(page).count();
  await box.press("Enter");
  const bubble = page.getByText("explain it in two sentences", { exact: false }).first();
  await bubble.waitFor();
  const { text, states, firstLength } = await nextAnswer(page, before);
  if (text.length < 20) fail(`question: the answer is "${text}"`);
  if (await watchLink(page).count()) fail("question: offered to watch");
  if (text.includes("$")) fail("question: a dollar figure with no balance read");
  // Streaming, not buffered: the bubble must have shown a shorter text before the full one.
  if (states < 2 || firstLength >= text.length) fail(`question: the answer was not streamed (${states} states, first ${firstLength} chars, final ${text.length})`);
  console.log(`ok  question: answer streamed (${states} states): "${text.replace(/\s+/g, " ").slice(0, 100)}"`);
  await shot(page, "2-question-answered");
}

async function junk(page: Page) {
  const before = await answers(page).count();
  await composer(page).fill("asdsada");
  await composer(page).press("Enter");
  const { text } = await nextAnswer(page, before);
  if (text.length < 10) fail("junk: the reply is empty");
  if (new URL(page.url()).pathname !== "/") fail(`junk: left the page for ${page.url()}`);
  if (await watchLink(page).count()) fail("junk: offered to watch");
  console.log(`ok  junk stays on / : "${text.replace(/\s+/g, " ")}"`);
}

/** Logged out, anyone may watch: Pyth ops gets Watch (focused), no rule cards, and is saved as its Squad's vault. */
async function addressFollowUp(page: Page, repo: TreasuryRepository) {
  const before = await answers(page).count();
  await composer(page).fill(PYTH_OPS_VAULT);
  await composer(page).press("Enter");
  // Mid-run: the extract row is done and the agent is on to the next check.
  await page.locator("li[data-status]").nth(1).waitFor({ timeout: ANSWER_TIMEOUT_MS });
  await shot(page, "3a-running", { settle: false });
  const watch = watchLink(page);
  await watch.waitFor({ timeout: ANSWER_TIMEOUT_MS });
  const { text } = await nextAnswer(page, before);
  if (await page.locator("[data-rule-card]").count()) fail("logged out: rule cards shown (adding rules needs a member)");
  const note = (await page.locator("[data-edit-locked]").last().innerText().catch(() => "")).trim();
  if (!note.includes(RULES_LOCKED_LINE)) fail(`logged out: the rules line says "${note}"`);
  console.log(`ok  Pyth ops as a follow-up, logged out: Watch shown, rules locked : "${text.replace(/\s+/g, " ")}"`);
  await shot(page, "3-two-turn-watch");
  // The newest Watch button takes focus when it appears, so Enter opens the treasury.
  await expectFocused(watch, "the Watch button is not focused");
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => url.pathname === `/t/${PYTH_OPS_VAULT}`, { timeout: 20_000 });
  console.log(`ok  Enter -> ${new URL(page.url()).pathname}`);
  // Watching with no rules still saves the treasury: it is in the sidebar.
  const listed = page.getByRole("list", { name: "Watched treasuries" }).getByRole("link", { name: /Pyth operations/ });
  await listed.waitFor({ timeout: 20_000 });
  if ((await listed.getAttribute("aria-current")) !== "page") fail("watch: the sidebar does not highlight the treasury");
  const row = await repo.get(PYTH_OPS_VAULT, "mainnet");
  if (row?.kind !== "squads_vault" || row.multisigAddress !== knownMultisigOf(PYTH_OPS_VAULT)) fail(`watch: saved as ${row?.kind ?? "nothing"} with multisig ${row?.multisigAddress ?? "none"}`);
  console.log("ok  watched with no rules, logged out: listed in the sidebar, saved as the vault of Pyth's Squad");
  await shot(page, "4-treasury-page");
}

/** Logged in as the test Squad's member, its vault pasted: traced to the Squad, so rule cards; Watch saves it as that Squad's vault. */
async function memberWatches(page: Page, squad: ReturnType<typeof e2eSquad>, repo: TreasuryRepository) {
  await logInAs(page.context(), baseUrl!, squad.member);
  await page.goto(new URL("/", baseUrl).href, { waitUntil: "networkidle" });
  const before = await answers(page).count();
  await composer(page).fill(squad.vault);
  await composer(page).press("Enter");
  const watch = watchLink(page);
  await watch.waitFor({ timeout: ANSWER_TIMEOUT_MS });
  const { text } = await nextAnswer(page, before);
  await page.locator("[data-rule-card]").first().waitFor({ timeout: ANSWER_TIMEOUT_MS });
  console.log(`ok  member, the test Squad's vault pasted: rule cards and Watch : "${text.replace(/\s+/g, " ")}"`);
  await shot(page, "5-member-vault-watch");
  await expectFocused(watch, "the Watch button is not focused");
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => url.pathname === `/t/${squad.vault}`, { timeout: 20_000 });
  const listed = page.getByRole("list", { name: "Your treasuries" }).locator('a[aria-current="page"]');
  await listed.waitFor({ timeout: 20_000 });
  const row = await repo.get(squad.vault, "devnet");
  if (row?.kind !== "squads_vault" || row.multisigAddress !== squad.multisig) fail(`member watch: saved as ${row?.kind ?? "nothing"} with multisig ${row?.multisigAddress ?? "none"}`);
  console.log(`ok  the pasted vault was traced to its Squad: "${(await listed.innerText()).replace(/\s+/g, " ")}" under Your treasuries`);
  await shot(page, "6-treasury-page");
}

/** A public-treasury card sends a message about it and gets the Watch button (logged out). */
async function cardClick(page: Page) {
  await page.goto(new URL("/", baseUrl!).href, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Pyth operations/ }).click();
  await page.getByText(PYTH_OPS_VAULT, { exact: false }).first().waitFor();
  await watchLink(page).waitFor({ timeout: ANSWER_TIMEOUT_MS });
  console.log("ok  a public-treasury card sends and gets Watch");
}

async function runOffline(page: Page) {
  const before = await answers(page).count();
  await composer(page).fill("what is a Squads multisig?");
  await composer(page).press("Enter");
  const { text } = await nextAnswer(page, before);
  if (!text.includes(OFFLINE_LINE)) fail(`offline: the reply is "${text}"`);
  if (await watchLink(page).count()) fail("offline: offered to watch");
  console.log(`ok  offline question: "${text}"`);
  await shot(page, "5-offline");
}

async function expectFocused(locator: Locator, message: string) {
  if (!(await locator.evaluate((el) => el === document.activeElement))) fail(message);
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`);
  process.exit(1);
});
