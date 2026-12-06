import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { setRuleEnabled } from "@/features/rules/application/manage-rules";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { allOf, metric } from "@/features/rules/domain/check";
import type { Rule } from "@/features/rules/domain/rule";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";
import * as schema from "@/features/treasury/data/db/schema";
import { alerts, rules, treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";
import { AlertRepository } from "@/features/watch/data/alert-repository";
import { WatchStateRepository } from "@/features/watch/data/watch-state-repository";
import { createExplainer } from "@/features/watch/application/explain-alert";
import { createTreasuryProcessor, type ProcessDeps } from "@/features/watch/application/process-treasury";
import { readRules } from "@/features/watch/application/read-rules";
import type { RuleFacts } from "@/features/watch/domain/alert";

import { coin, snapshot } from "../../rules/domain/snapshot-builder";

const WALLET = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const TARGET = { address: WALLET, network: "mainnet" as const };
/** PGlite starts slowly when the machine is busy (e.g. a build running in parallel). */
const HOOK_TIMEOUT_MS = 30_000;
/** Holds while SOL is under $57: "if SOL reaches $57" made when SOL was below it. */
const LEVEL = { text: "if SOL reaches $57", check: allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 })), addedBy: "you" as const };
/** Broken from the start (USDC is 80%): a rule that is not a price level keeps today's behaviour. */
const CAP = { text: "No single coin above 10% of the treasury", check: allOf(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 10 })), addedBy: "thresh" as const };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The whole fire / switch-off / re-arm cycle of a price-level rule, on the real repositories and migrations, with the
 * watch tick's own rule reading (readRules) and processor. Only the market (SOL's price), the vote, the model and
 * Telegram are stand-ins. Interleavings (a member turning the rule on mid-tick, a tick dying) are made by wrapping deps.
 */
describe("a price-level rule's fire, switch-off and re-arm, on the database (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const treasuryRepo = new TreasuryRepository(db);
  const ruleRepo = new RuleRepository(db);
  const alertRepo = new AlertRepository(db);
  /** SOL's price as the tick (and the turn-on guard) reads it; $40 is well under the level (ok, not "close"). */
  let price = 40;
  let clock = Date.parse("2026-12-06T10:00:00Z");
  let treasury: WatchedTreasury;
  let level: Rule;

  const market = async (): Promise<RuleSnapshot> => snapshot({ coins: [coin({ symbol: "SOL", sharePct: 20, priceUsd: price }), coin({ symbol: "USDC", sharePct: 80, stable: true, priceUsd: 1 })] });

  /** The tick's deps as server-watch wires them, on the database; `over` swaps in a wrapped one. */
  function deps(over: Partial<ProcessDeps> = {}): ProcessDeps {
    return {
      world: async (t) => ({ rules: await readRules(t, { rules: ruleRepo, snapshot: market }), payments: null, coins: null, notes: [] }),
      state: new WatchStateRepository(db),
      alerts: alertRepo,
      news: async () => [],
      vote: async () => ({ status: "none", reason: "No vote in this test." }),
      explain: createExplainer(null),
      switchOffFired: (t, ids) => ruleRepo.switchOffFired(t.id, ids),
      telegram: { groupOf: async () => null, groupSize: async () => 1, post: async () => 0 },
      voteUrl: async () => null,
      appBaseUrl: "http://localhost:3100",
      now: () => clock,
      newOwner: () => crypto.randomUUID(),
      leaseTtlMs: 120_000,
      ...over,
    };
  }
  /** One tick, a minute after the last. */
  const tick = (over: Partial<ProcessDeps> = {}) => {
    clock += 60_000;
    return createTreasuryProcessor(deps(over))(treasury, { assertLive: () => undefined });
  };
  const ruleRow = async (id = level.id) => (await db.select().from(rules).where(eq(rules.id, id)))[0];
  const alertsOf = async (kind: "rule_broken" | "rule_recovered", id = level.id) =>
    (await db.select().from(alerts)).filter((a) => a.kind === kind && (a.facts as RuleFacts).ruleId === id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const storedStatuses = async () => (await new WatchStateRepository(db).get(treasury.id))?.ruleStatuses ?? {};
  /** The member turns the rule on through the same guard the Rules tab and Telegram use (it reads SOL's price now). */
  const turnOn = () => setRuleEnabled({ treasuries: treasuryRepo, rules: ruleRepo, snapshot: market }, TARGET, level.id, true);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(treasuries);
    price = 40;
    treasury = await treasuryRepo.watch({ ...TARGET, kind: "wallet" });
    [level] = await ruleRepo.add(treasury.id, [LEVEL]);
    // A first tick while the level holds: the baseline every case starts from.
    await tick();
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("fires once on the crossing, then switches itself off; nothing more while it is off", async () => {
    const [cap] = await ruleRepo.add(treasury.id, [CAP]);
    price = 58;
    expect(await tick()).toMatchObject({ status: "ok" });
    const [fired] = await alertsOf("rule_broken");
    expect(fired.facts).toMatchObject({ ruleId: level.id, turnedOff: true });
    expect((await ruleRow()).enabled).toBe(false);
    expect(Object.keys(await storedStatuses()).some((key) => key.startsWith(level.id))).toBe(false);
    // The other rule broke too, and stays on: only price levels fire once.
    expect(await alertsOf("rule_broken", cap.id)).toHaveLength(1);
    expect((await ruleRow(cap.id)).enabled).toBe(true);

    await tick();
    await tick();
    expect(await alertsOf("rule_broken")).toHaveLength(1);
  });

  describe("a member turning the rule on again while the tick switches it off", () => {
    /**
     * The crossing tick, with the rule turned on again after the tick read it (its arm) and stored its alert, just before
     * the switch-off statement: the last point the tick's code yields. (PGlite has one connection, so two statements can't
     * run at once here; in Postgres the single UPDATE checks the row as it writes it.)
     */
    async function racedCrossing() {
      price = 58;
      const rearmFirst: ProcessDeps["switchOffFired"] = async (t, ids) => {
        await sleep(5);
        await ruleRepo.setEnabled(t.id, level.id, true);
        return ruleRepo.switchOffFired(t.id, ids);
      };
      await tick({ switchOffFired: rearmFirst });
    }

    it("wins: the rule stays on, armed after the alert", async () => {
      await racedCrossing();
      const [fired] = await alertsOf("rule_broken");
      const row = await ruleRow();
      expect(row.enabled).toBe(true);
      expect(row.armedAt.getTime()).toBeGreaterThan(fired.createdAt.getTime());
    });

    it("the new arm starts afresh: still past the level, it fires once under that arm and is switched off", async () => {
      await racedCrossing();
      expect(await tick()).toMatchObject({ status: "ok", alerts: 1 });
      expect(await alertsOf("rule_broken")).toHaveLength(2);
      expect((await ruleRow()).enabled).toBe(false);
    });

    it("the new arm's own alert carries its arm, the old one's the arm it was read under", async () => {
      const before = (await ruleRow()).armedAt.toISOString();
      await racedCrossing();
      await tick();
      const [first, second] = await alertsOf("rule_broken");
      expect((first.facts as RuleFacts).armedAt).toBe(before);
      expect((second.facts as RuleFacts).armedAt).toBe((await ruleRow()).armedAt.toISOString());
    });

    it("the new arm starts afresh: back under the level is no \"Back to OK\" for the old arm, and the rule stays on", async () => {
      await racedCrossing();
      price = 40;
      expect(await tick()).toMatchObject({ status: "ok", alerts: 0 });
      expect(await alertsOf("rule_recovered")).toEqual([]);
      expect((await ruleRow()).enabled).toBe(true);
      // The next crossing fires once more and switches it off.
      price = 58;
      await tick();
      expect(await alertsOf("rule_broken")).toHaveLength(2);
      expect((await ruleRow()).enabled).toBe(false);
    });
  });

  it("a member turning the rule on again after the tick read it, before its alert is stored: the old arm's alert does not switch the new arm off", async () => {
    price = 58;
    // The tick read the rule under its arm; while it drafts the vote and explains the alert, the rule is turned on again.
    // Its alert is then stored after the new armed_at, but it is the old arm's (facts.armedAt), so it is not the new arm's firing.
    const rearmBeforeInsert = {
      insertNew: async (...args: Parameters<AlertRepository["insertNew"]>) => {
        await sleep(5);
        await ruleRepo.setEnabled(treasury.id, level.id, true);
        await sleep(5);
        return alertRepo.insertNew(...args);
      },
      awaitingPost: (...args: Parameters<AlertRepository["awaitingPost"]>) => alertRepo.awaitingPost(...args),
      markPosted: (...args: Parameters<AlertRepository["markPosted"]>) => alertRepo.markPosted(...args),
      setStatus: (...args: Parameters<AlertRepository["setStatus"]>) => alertRepo.setStatus(...args),
    };
    await tick({ alerts: rearmBeforeInsert });
    const [stored] = await alertsOf("rule_broken");
    const row = await ruleRow();
    expect(stored.createdAt.getTime()).toBeGreaterThan(row.armedAt.getTime()); // made after the new arm: time alone would count it
    expect((stored.facts as RuleFacts).armedAt).not.toBe(row.armedAt.toISOString());
    expect(row.enabled).toBe(true);
    expect(await tick()).toMatchObject({ status: "ok" }); // a retry of the switch-off finds nothing either
    // Still past the level, the new arm then fires once on its own and is switched off.
    expect(await alertsOf("rule_broken")).toHaveLength(2);
    expect((await ruleRow()).enabled).toBe(false);
  });

  it("a tick that died after storing the alert, before the switch-off: the next tick switches the rule off, with no second alert", async () => {
    price = 58;
    await expect(
      tick({
        switchOffFired: async () => {
          throw new Error("the tick died");
        },
      }),
    ).rejects.toThrow("the tick died");
    expect(await alertsOf("rule_broken")).toHaveLength(1);
    expect((await ruleRow()).enabled).toBe(true);

    expect(await tick()).toMatchObject({ status: "ok", alerts: 0 }); // the same baseline: the same key, so no second alert
    expect(await alertsOf("rule_broken")).toHaveLength(1);
    expect((await ruleRow()).enabled).toBe(false);
  });

  it("a tick that died before saving its baseline, then the rule turned on again and a new crossing: a new alert, and off again", async () => {
    price = 58;
    const state = new WatchStateRepository(db);
    state.save = async () => {
      throw new Error("baseline not saved");
    };
    await expect(tick({ state })).rejects.toThrow("baseline not saved");
    expect(await alertsOf("rule_broken")).toHaveLength(1);
    expect((await ruleRow()).enabled).toBe(false);

    // Back under the level, the member turns it on again (the guard reads the price), and it crosses again before any
    // tick saved a baseline: the tick measures from the same stored baseline time as the one that died.
    await sleep(5);
    price = 40;
    expect((await turnOn()).enabled).toBe(true);
    price = 58;
    expect(await tick()).toMatchObject({ status: "ok", alerts: 1 });
    const [first, second] = await alertsOf("rule_broken");
    expect(second.dedupeKey).not.toBe(first.dedupeKey);
    expect(second.facts).toMatchObject({ turnedOff: true });
    expect((await ruleRow()).enabled).toBe(false);
  });

  it("alerts for the rule of another arm, or with no arm recorded, are ignored: it stays on until a crossing of its own", async () => {
    const stale = (key: string, armedAt: string | null) => ({
      treasuryId: treasury.id,
      kind: "rule_broken" as const,
      dedupeKey: `${treasury.id}:rule_broken:${key}`,
      title: "Rule broken: if SOL reaches $57",
      body: "SOL reached $57.",
      facts: { kind: "rule_broken", ruleId: level.id, ruleText: LEVEL.text, now: "$57.10", detail: "d", vote: null, turnedOff: true, ...(armedAt ? { armedAt } : {}) },
      source: "Rule check · CoinGecko data",
    });
    // A firing of an earlier arm (the rule fired, was switched off and turned on again since), and one stored before arms
    // were recorded: both made after the rule's armed_at, so only their arm keeps them from counting.
    await db.insert(alerts).values([stale(`${level.id}@2026-01-01T00:00:00.000Z:first`, "2026-01-01T00:00:00.000Z"), stale(`${level.id}:first`, null)]);
    await tick();
    await tick();
    expect((await ruleRow()).enabled).toBe(true);

    price = 58;
    await tick();
    const arm = (await ruleRow()).armedAt.toISOString();
    expect((await alertsOf("rule_broken")).map((a) => (a.facts as RuleFacts).armedAt ?? null)).toEqual(expect.arrayContaining(["2026-01-01T00:00:00.000Z", null, arm]));
    expect((await ruleRow()).enabled).toBe(false);
  });
});
