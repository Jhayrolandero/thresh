/**
 * End-to-end check of the watch loop in headless Chrome, against a running dev
 * server and the real database (devnet demo treasury, real devnet vote):
 *   1. seeds the demo treasury's watch state so its 40% rule counts as "ok" before the tick
 *      (the rule is broken now, so the tick sees it break)
 *   2. GET /api/cron/watch without the secret is refused; with it, one tick runs
 *   3. the tick made one "rule broken" alert for that rule, linked to a drafted vote
 *      (the open one: no new proposal while one is open), not posted (no group is linked)
 *   4. the Alerts tab lists it: kind, title, explanation, source chip, "Review draft vote"
 *      (an Explorer link) and "Ask why"; the filters count it; "Data by CoinGecko API" shows
 *   5. the dashboard's "What Thresh noticed" lists it too
 *   6. "Ask why" opens the home chat with "Why: <title>" in the box
 *   7. a second tick makes no second alert for the same break
 * Every tick it triggers is limited to the demo treasury (?only=<vault>&network=devnet), so it never
 * reads, alerts or drafts on any other watched treasury (a mainnet Squad would get a real vote).
 * Finally removes only the alert rows it asserted on (by id) and puts back only the demo
 * treasury's watch state, and only if no other tick changed it since the test last wrote it
 * (on-chain proposals stay). Refuses to run when any treasury is linked to Telegram:
 * the tick would post to a real group. Screenshots go to .qa/alerts (or --shots=<dir>).
 * Needs DATABASE_URL and CRON_SECRET (the server reads the same .env), and the migrated tables.
 * Run: pnpm e2e:alerts http://localhost:3700 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { config } from "dotenv";
import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import { chromium, type Page } from "playwright-core";

import { RuleRepository } from "@/features/rules/data/rule-repository";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { alerts, telegramLinks, watchState } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const DEMO_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
/** A tick reads every watched treasury (CoinGecko, RPC) and may draft a vote. */
const TICK_TIMEOUT_MS = 180_000;
const PAGE_TIMEOUT_MS = 90_000;
const SETTLE_MS = 800;

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/alerts";

function fail(message: string): never {
  throw new Error(message);
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(shotsDir, { recursive: true });
  await page.waitForTimeout(SETTLE_MS);
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot: ${path}`);
}

type TickSummary = { treasuries: { address: string; network: string; status: string; alerts: number; error?: string }[] };

async function tick(secret: string | null): Promise<Response> {
  // Only the devnet demo treasury: a tick over every treasury could draft a real mainnet vote.
  const url = new URL("/api/cron/watch", baseUrl);
  url.searchParams.set("only", DEMO_VAULT);
  url.searchParams.set("network", "devnet");
  return fetch(url.href, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
    signal: AbortSignal.timeout(TICK_TIMEOUT_MS),
  });
}

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:alerts <dev server URL, e.g. http://localhost:3700> [--shots=<dir>]");
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) fail("CRON_SECRET is not set (the server needs the same one)");
  const db = createServerDb();

  const treasury = await new TreasuryRepository(db).get(DEMO_VAULT, "devnet");
  if (!treasury) fail("the devnet demo treasury is not watched in this database");
  if ((await db.select().from(telegramLinks)).length > 0) fail("a treasury is linked to Telegram: the tick would post to a real group. Unlink it first.");
  const rule = (await new RuleRepository(db).listByTreasury(treasury.id)).find((r) => r.text.includes("40%"));
  if (!rule) fail("the demo treasury has no 40% rule");

  const startedAt = new Date();
  const demoState = async () => (await db.select().from(watchState).where(eq(watchState.treasuryId, treasury.id)))[0];
  const stateBefore = await demoState();
  /** The demo state as this test last left it: what the cleanup may put back, if nothing else has touched it since. */
  let stateWritten: Awaited<ReturnType<typeof demoState>> | null = null;
  /** The alert rows this test asserted on: the only ones the cleanup deletes. */
  const createdAlertIds = new Set<string>();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  const pageErrors: string[] = [];
  try {
    // 1. The rule was fine at the last tick; the tick will see it break.
    const seeded = {
      lastRuleStatuses: { ...(stateBefore?.lastRuleStatuses as Record<string, string> | undefined), [rule.id]: "ok" },
      lastTickAt: new Date(Date.now() - 5 * 60_000),
    };
    await db.insert(watchState).values({ treasuryId: treasury.id, ...seeded }).onConflictDoUpdate({ target: watchState.treasuryId, set: seeded });
    stateWritten = (await demoState()) ?? null;
    console.log(`ok  seeded: "${rule.text}" was ok at the last tick`);

    // 2. The cron route.
    if ((await tick(null)).status !== 401) fail("the cron route ran without the secret");
    if ((await tick("not-the-secret")).status !== 401) fail("the cron route ran with a wrong secret");
    const first = await tick(secret);
    if (first.status !== 200) fail(`the cron route answered ${first.status}`);
    const summary = (await first.json()) as TickSummary;
    if (summary.treasuries.some((t) => t.address !== DEMO_VAULT || t.network !== "devnet")) fail("the tick read a treasury other than the demo one");
    const mineResult = summary.treasuries.find((t) => t.address === DEMO_VAULT && t.network === "devnet");
    if (!mineResult || mineResult.status !== "ok") fail(`the tick did not read the demo treasury: ${mineResult?.status ?? "missing"} ${mineResult?.error ?? ""}`);
    stateWritten = (await demoState()) ?? null;
    console.log(`ok  tick: ${summary.treasuries.map((t) => `${t.network} ${t.status} alerts=${t.alerts}`).join(" | ")}`);

    // 3. The alert in the database.
    const made = await db
      .select()
      .from(alerts)
      .where(and(eq(alerts.treasuryId, treasury.id), eq(alerts.kind, "rule_broken"), gte(alerts.createdAt, startedAt)));
    const forRule = made.filter((a) => (a.facts as { ruleId?: string }).ruleId === rule.id);
    if (forRule.length !== 1) fail(`expected 1 rule_broken alert for the 40% rule, found ${forRule.length}`);
    const alert = forRule[0];
    createdAlertIds.add(alert.id);
    if (!alert.squadDraftId) fail(`the alert has no draft vote (${JSON.stringify((alert.facts as { vote?: unknown }).vote)})`);
    if (alert.telegramStatus !== "not_linked") fail(`the alert's telegram status is ${alert.telegramStatus}`);
    console.log(`ok  alert: "${alert.title}" · "${alert.body}" · vote ${JSON.stringify((alert.facts as { vote?: unknown }).vote)}`);

    // 4. The Alerts tab.
    const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
    page.on("pageerror", (error) => pageErrors.push(error.message.split("\n")[0]));
    page.on("console", (message) => {
      if (message.type() === "error") pageErrors.push(`console: ${message.text().split("\n")[0].slice(0, 160)}`);
    });
    await page.goto(new URL(`/t/${DEMO_VAULT}/alerts?network=devnet`, baseUrl).href, { waitUntil: "domcontentloaded" });
    const card = page.locator("[data-alert-card][data-alert-kind='rule_broken']").filter({ hasText: rule.text }).first();
    await card.waitFor({ timeout: PAGE_TIMEOUT_MS });
    await page.waitForFunction(() => document.querySelectorAll('[data-state="loading"]').length === 0, undefined, { timeout: PAGE_TIMEOUT_MS });
    const text = (await card.innerText()).replace(/\s+/g, " ");
    for (const part of ["RULE BROKEN", "New", alert.title, alert.body, alert.source, "Review draft vote", "Ask why"]) {
      if (!text.toLowerCase().includes(part.toLowerCase())) fail(`the alert card lacks "${part}": ${text}`);
    }
    const vote = await card.locator("[data-review-vote]").getAttribute("href");
    if (!vote?.startsWith("https://explorer.solana.com/") || !vote.includes("cluster=devnet")) fail(`"Review draft vote" links to ${vote}`);
    if (!(await page.getByText("Data by CoinGecko API").count())) fail("the Alerts tab has no CoinGecko attribution");
    if ((await page.getByText("Holders").count()) > 0) fail("the filters show Holders");
    if ((await page.getByText("This was expected").count()) > 0) fail('the cards show "This was expected"');
    const checked = (await page.locator("[data-last-checked]").first().innerText()).trim();
    if (!/^Checked (just now|\d+m ago)$/.test(checked)) fail(`the tab says "${checked}"`);
    const tabs = await page.getByRole("tab").allInnerTexts();
    const rulesTab = tabs.find((t) => t.startsWith("Rules")) ?? "";
    if (!/^Rules\s+[1-9]/.test(rulesTab)) fail(`the Rules filter reads "${rulesTab}"`);
    console.log(`ok  alerts tab: ${text.slice(0, 200)}... vote ${vote}; filters: ${tabs.map((t) => t.replace(/\s+/g, " ")).join(" | ")}; ${checked}`);
    await shot(page, "1-alerts-tab");
    await page.getByRole("tab", { name: /^Payments/ }).click();
    if (await page.locator("[data-alert-card]").count()) fail("the Payments filter still lists alerts");
    if (!(await page.locator("[data-alerts-empty]").count())) fail("the empty filter says nothing");
    await page.getByRole("tab", { name: /^Rules/ }).click();
    if (!(await page.locator("[data-alert-card]").count())) fail("the Rules filter lists no alerts");

    // 5. The dashboard.
    await page.goto(new URL(`/t/${DEMO_VAULT}?network=devnet`, baseUrl).href, { waitUntil: "domcontentloaded" });
    const noticed = page.locator('[data-tile="noticed"][data-state="ok"]');
    await noticed.waitFor({ timeout: PAGE_TIMEOUT_MS });
    await page.waitForFunction(() => document.querySelectorAll('[data-state="loading"]').length === 0, undefined, { timeout: PAGE_TIMEOUT_MS });
    if ((await noticed.getAttribute("data-source")) !== "alerts") fail("What Thresh noticed is not showing alerts");
    const listed = await noticed.locator("[data-alert-card]").count();
    if (listed < 1 || listed > 5) fail(`What Thresh noticed lists ${listed} alerts`);
    if (!(await noticed.getByText(alert.title).count())) fail("What Thresh noticed does not list the new alert");
    console.log(`ok  dashboard: What Thresh noticed lists ${listed} alerts, the new one among them`);
    await shot(page, "2-dashboard-noticed");

    // 6. Ask why.
    await noticed.locator("[data-alert-card]").filter({ hasText: alert.title }).first().getByRole("link", { name: "Ask why" }).click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: PAGE_TIMEOUT_MS });
    const composer = page.getByLabel("Message Thresh");
    await composer.waitFor({ timeout: PAGE_TIMEOUT_MS });
    const prefilled = await composer.inputValue();
    if (prefilled !== `Why: ${alert.title}`) fail(`"Ask why" put "${prefilled}" in the chat box`);
    console.log(`ok  ask why: the home chat opens with "${prefilled}"`);

    // 7. A second tick makes no second alert for the same break.
    const second = await tick(secret);
    if (second.status !== 200) fail(`the second tick answered ${second.status}`);
    stateWritten = (await demoState()) ?? null;
    const again = ((await second.json()) as TickSummary).treasuries.find((t) => t.address === DEMO_VAULT && t.network === "devnet");
    if (again?.status !== "ok") fail(`the second tick did not read the demo treasury (${again?.status ?? "missing"})`);
    const after = (await db.select().from(alerts).where(and(eq(alerts.treasuryId, treasury.id), eq(alerts.kind, "rule_broken")))).filter(
      (a) => (a.facts as { ruleId?: string }).ruleId === rule.id && a.createdAt >= startedAt,
    );
    if (after.length !== 1 || after[0].dedupeKey !== alert.dedupeKey) fail(`the second tick left ${after.length} alerts for the rule, expected the same one`);
    console.log(`ok  no duplicate: the second tick made ${again.alerts} new alerts for the demo treasury`);

    if (pageErrors.length) fail(`page errors: ${pageErrors.join(" | ")}`);
  } finally {
    await browser.close();
    // Leave our own traces out of the database: the alert rows asserted on, and the demo treasury's state.
    const removed = createdAlertIds.size ? await db.delete(alerts).where(inArray(alerts.id, [...createdAlertIds])).returning({ id: alerts.id }) : [];
    let restored = "left the demo watch state alone (nothing written, or another tick changed it)";
    // Only when the row is still exactly what this test left (same last tick, no lease held): then no other tick has run on it.
    const untouched = stateWritten
      ? and(
          eq(watchState.treasuryId, treasury.id),
          stateWritten.lastTickAt ? eq(watchState.lastTickAt, stateWritten.lastTickAt) : isNull(watchState.lastTickAt),
          isNull(watchState.leaseOwner),
        )
      : null;
    if (untouched) {
      const back = stateBefore
        ? await db
            .update(watchState)
            .set({
              lastPaymentCursor: stateBefore.lastPaymentCursor,
              lastPaymentTime: stateBefore.lastPaymentTime,
              lastRuleStatuses: stateBefore.lastRuleStatuses,
              lastTickAt: stateBefore.lastTickAt,
              lastError: stateBefore.lastError,
            })
            .where(untouched)
            .returning({ id: watchState.treasuryId })
        : await db.delete(watchState).where(untouched).returning({ id: watchState.treasuryId });
      if (back.length > 0) restored = stateBefore ? "restored the demo watch state" : "removed the demo watch state the test created";
    }
    console.log(`cleanup: removed ${removed.length} alerts the test asserted on; ${restored}`);
  }
  console.log("e2e:alerts passed");
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`);
  process.exit(1);
});
