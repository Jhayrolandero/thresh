/**
 * End-to-end check of home page onboarding in headless Chrome (the system
 * Chrome, driven by playwright-core), against a running dev server.
 *   1. garbage -> stays on / and shows the agent's explanation
 *   2. the Pyth ops address -> "Watch this treasury" (focused) -> Enter -> /t/<address>
 * Exits 1 on any failure.
 * Run: pnpm e2e:onboard http://localhost:3200 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Page } from "playwright-core";

const PYTH_OPS = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** Model + RPC + CoinGecko, or the 20s fallback: generous but bounded. */
const ANSWER_TIMEOUT_MS = 60_000;
/** Lets the 500ms entry fade finish, so shots show the settled state. */
const SETTLE_MS = 700;

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length);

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

async function send(page: Page, text: string) {
  const input = page.getByLabel("Treasury address or Squads link");
  await input.fill(text);
  await input.press("Enter");
}

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:onboard <dev server URL, e.g. http://localhost:3200>");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await page.goto(new URL("/", baseUrl).href, { waitUntil: "networkidle" });
    await page.getByLabel("Treasury address or Squads link").waitFor();
    await shot(page, "1-idle");

    // 1. Garbage stays on the page with an explanation.
    await send(page, "asdsada");
    const answer = page.getByRole("status").filter({ hasText: "In one line:" });
    await answer.waitFor({ timeout: ANSWER_TIMEOUT_MS });
    const explanation = (await answer.innerText()).replace("In one line:", "").trim();
    if (explanation.length < 10) fail("garbage: the explanation is empty");
    if (new URL(page.url()).pathname !== "/") fail(`garbage: left the page for ${page.url()}`);
    if (await page.getByRole("link", { name: "Watch this treasury" }).count()) fail("garbage: offered to watch");
    console.log(`ok  garbage stays on / : "${explanation}"`);
    await shot(page, "2-junk-input");

    // 2. The Pyth ops wallet gets the button, which opens its treasury page.
    await send(page, PYTH_OPS);
    // Mid-run: the extract row is done and the agent is on to the next check.
    await page.locator("li[data-status]").nth(1).waitFor({ timeout: ANSWER_TIMEOUT_MS });
    await shot(page, "3-running", { settle: false });
    const watch = page.getByRole("link", { name: "Watch this treasury" });
    await watch.waitFor({ timeout: ANSWER_TIMEOUT_MS });
    const summary = (await page.getByRole("status").filter({ hasText: "In one line:" }).innerText()).trim();
    console.log(`ok  Pyth ops: button shown : "${summary}"`);
    await shot(page, "4-wallet-found");
    // The button takes focus when it appears, so Enter opens the treasury.
    if (!(await watch.evaluate((el) => el === document.activeElement))) fail("Pyth ops: the Watch button is not focused");
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === `/t/${PYTH_OPS}`, { timeout: 20_000 });
    console.log(`ok  Enter -> ${new URL(page.url()).pathname}`);
    await shot(page, "5-treasury-page");
  } finally {
    await browser.close();
  }
  console.log("e2e:onboard passed");
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`);
  process.exit(1);
});
