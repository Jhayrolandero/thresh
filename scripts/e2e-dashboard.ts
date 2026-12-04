/**
 * End-to-end check of the treasury Dashboard tab in headless Chrome (the
 * system Chrome, driven by playwright-core), against a running server.
 * Opens three treasuries, waits for every tile to stop loading, and asserts
 * each tile shows numbers or an explicit empty/unavailable state (never an
 * error), and that no Next error overlay or page error appeared:
 *   - the Pyth ops vault (mainnet)
 *   - the Jito Foundation vault (mainnet)
 *   - the devnet demo treasury (?network=devnet)
 * Screenshots go to .qa/dashboard (or --shots=<dir>). Exits 1 on any failure.
 * Run: pnpm e2e:dashboard http://localhost:3300 [--shots=<dir>] [--width=<px>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Page } from "playwright-core";

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** Eight CoinGecko-backed tiles stream in on their own; the slowest chains a few calls. */
const TILES_TIMEOUT_MS = 90_000;
/** The header's Squads read takes several public-RPC calls. */
const HEADER_TIMEOUT_MS = 45_000;
/** Lets the entry fade finish, so shots show the settled state. */
const SETTLE_MS = 800;

const TILES = [
  "total-value",
  "value-history",
  "stable-share",
  "money-flow",
  "holdings",
  "market",
  "sell-cost",
  "news",
  "rules",
  "noticed",
] as const;
type TileId = (typeof TILES)[number];

type Target = {
  name: string;
  path: string;
  /** Tiles that must be unavailable (devnet has no onchain data). */
  unavailable?: TileId[];
  /** Tiles that must be ok, with a number in them. */
  numbers?: TileId[];
};

const TARGETS: Target[] = [
  { name: "pyth-ops", path: "/t/GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2", numbers: ["total-value", "holdings"] },
  { name: "jito", path: "/t/8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ", numbers: ["total-value", "holdings"] },
  {
    name: "devnet",
    path: "/t/BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn?network=devnet",
    unavailable: ["money-flow", "sell-cost", "noticed"],
    numbers: ["total-value", "holdings"],
  },
];

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const width = Number(args.find((a) => a.startsWith("--width="))?.slice("--width=".length)) || 1360;
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/dashboard";

/** The tiles of the grid: the rules strip, the timeline and the news column below it have no fixed size. */
const GRID_TILES: readonly string[] = TILES.filter((id) => id !== "rules" && id !== "noticed" && id !== "news");

const tile = (page: Page, id: string) => page.locator(`[data-tile="${id}"]`);

async function check(page: Page, target: Target, failures: string[]) {
  const problems: string[] = [];
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message.split("\n")[0]));
  // Console errors catch what pageerror does not, such as a hydration mismatch.
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(`console: ${message.text().split("\n")[0].slice(0, 160)}`);
  });
  // Remember how tall each tile was as a skeleton (the last height measured before it settled).
  await page.addInitScript(() => {
    const seen: Record<string, number> = {};
    (window as unknown as { __loadingHeights: Record<string, number> }).__loadingHeights = seen;
    setInterval(() => {
      for (const el of document.querySelectorAll('[data-tile][data-state="loading"]')) {
        const id = el.getAttribute("data-tile") ?? "";
        const height = el.getBoundingClientRect().height;
        if (height > 0) seen[id] = height;
      }
    }, 25);
  });

  await page.goto(new URL(target.path, baseUrl).href, { waitUntil: "domcontentloaded" });
  await page.locator('[data-tile="total-value"]').first().waitFor({ timeout: TILES_TIMEOUT_MS });
  await page.waitForFunction(
    () => document.querySelectorAll("[data-tile]").length >= 10 && document.querySelectorAll('[data-state="loading"]').length === 0,
    undefined,
    { timeout: TILES_TIMEOUT_MS },
  );

  for (const id of TILES) {
    const count = await tile(page, id).count();
    if (count !== 1) {
      problems.push(`${id}: ${count} tiles on the page, expected 1`);
      continue;
    }
    const state = await tile(page, id).getAttribute("data-state");
    const text = (await tile(page, id).innerText()).replace(/\s+/g, " ").trim();
    console.log(`  ${state?.padEnd(11)} ${id}: ${text.slice(0, 110)}`);
    if (state === "error") problems.push(`${id}: error state: ${text.slice(0, 160)}`);
    else if (state === "loading" || state === null) problems.push(`${id}: still ${state ?? "without a state"}`);
    // "What Thresh noticed" lists the watch loop's alerts once it has made some, even where payments are unavailable (devnet).
    const showsAlerts = id === "noticed" && state === "ok" && (await tile(page, id).locator("[data-alert-card]").count()) > 0;
    if (target.unavailable?.includes(id) && state !== "unavailable" && !showsAlerts) problems.push(`${id}: expected unavailable, got ${state}`);
    if (target.numbers?.includes(id) && (state !== "ok" || !/\d/.test(text))) problems.push(`${id}: expected numbers, got ${state}`);
  }

  // No layout jump: a tile is as tall settled as its skeleton was, and its content fits.
  const loading = await page.evaluate(() => (window as unknown as { __loadingHeights: Record<string, number> }).__loadingHeights);
  const jumps: string[] = [];
  for (const id of GRID_TILES) {
    const box = await tile(page, id).evaluate((el) => ({ height: el.getBoundingClientRect().height, overflow: el.scrollHeight - el.clientHeight }));
    if (box.overflow > 1) problems.push(`${id}: content overflows its tile by ${box.overflow}px`);
    if (id in loading && Math.abs(loading[id] - box.height) > 1) jumps.push(`${id} ${Math.round(loading[id])}→${Math.round(box.height)}`);
  }
  console.log(`  skeleton heights seen for ${Object.keys(loading).filter((id) => GRID_TILES.includes(id)).length} of ${GRID_TILES.length} grid tiles`);
  if (jumps.length) problems.push(`layout jump from skeleton to tile: ${jumps.join(", ")}`);

  // No hardcoded design numbers: the total must be what the tile says, in dollars.
  const total = await page.getByTestId("total-usd").innerText().catch(() => "");
  if (!/^\$[\d,]+(\.\d+)?$|^\$0\.\d+$/.test(total)) problems.push(`total-value: "${total}" is not a dollar amount`);
  console.log(`  total: ${total}`);

  if (await page.locator("[data-nextjs-dialog-content], [data-nextjs-dialog-body], [data-nextjs-dialog-overlay], nextjs-portal [role=dialog]").count()) {
    problems.push("a Next error overlay is showing");
  }
  if (pageErrors.length) problems.push(`page errors: ${pageErrors.join(" | ")}`);
  if (!(await page.locator('[data-tile="value-history"] button[aria-pressed]').count())) {
    problems.push("value-history: no range buttons");
  } else {
    // The 7D / 30D / 90D switch changes the chart's label.
    const before = await tile(page, "value-history").locator("h2").innerText();
    const other = await tile(page, "value-history").locator('button[aria-pressed="false"]').first();
    await other.click();
    const after = await tile(page, "value-history").locator("h2").innerText();
    if (before === after) problems.push("value-history: range buttons do not change the chart");
    await tile(page, "value-history").locator('button:has-text("30D")').click();
  }

  // The tabs keep the network of the treasury.
  const rulesHref = await page.getByRole("link", { name: "Rules", exact: true }).getAttribute("href");
  if (target.path.includes("network=devnet") !== Boolean(rulesHref?.includes("network=devnet"))) {
    problems.push(`the Rules tab link lost the network: ${rulesHref}`);
  }

  // Header: the checked-at note appears once the status read is back; the Squads badge only when proven.
  const checked = await page
    .getByTestId("checked-ago")
    .waitFor({ timeout: HEADER_TIMEOUT_MS })
    .then(() => true, () => false);
  if (!checked) problems.push("header: no 'Checked … ago' note");
  const squads = (await page.getByTestId("squads-badge").count()) ? await page.getByTestId("squads-badge").innerText() : "none";
  console.log(`  header: squads badge ${squads}; checked note ${checked ? "shown" : "missing"}`);

  mkdirSync(shotsDir, { recursive: true });
  await page.waitForTimeout(SETTLE_MS);
  const path = join(shotsDir, `${target.name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot: ${path}`);

  for (const problem of problems) failures.push(`${target.name}: ${problem}`);
}

async function main() {
  if (!baseUrl) throw new Error("usage: pnpm e2e:dashboard <server URL, e.g. http://localhost:3300> [--shots=<dir>]");
  const failures: string[] = [];
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  try {
    for (const target of TARGETS) {
      console.log(target.name);
      const context = await browser.newContext({ viewport: { width, height: 1000 } });
      try {
        await check(await context.newPage(), target, failures);
      } catch (error) {
        failures.push(`${target.name}: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  if (failures.length) throw new Error(`\n  ${failures.join("\n  ")}`);
  console.log("e2e:dashboard passed");
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
