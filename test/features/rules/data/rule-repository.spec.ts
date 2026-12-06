import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { addRule, deleteRule, setRuleEnabled, startWatching, RuleInputError } from "@/features/rules/application/manage-rules";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { allOf, metric, payments } from "@/features/rules/domain/check";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";
import * as schema from "@/features/treasury/data/db/schema";
import { alerts, rules, treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

import { coin, snapshot } from "../domain/snapshot-builder";

const WALLET = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const OTHER = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
/** PGlite starts slowly when the machine is busy (e.g. a build running in parallel). */
const HOOK_TIMEOUT_MS = 30_000;

const CAP = { text: "No single coin above 40% of the treasury", check: allOf(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 })), addedBy: "thresh" as const };
const NEW_PAYEE = {
  text: "ping us if we pay someone new more than 2k",
  check: allOf(payments({ field: "amount_usd", op: ">", value: 2000 }, { field: "to_new_address", op: "=", value: true })),
  addedBy: "you" as const,
};

describe("rules on the database (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const treasuryRepo = new TreasuryRepository(db);
  const ruleRepo = new RuleRepository(db);
  /** The treasury as the tick reads it: SOL at a price with a share of the treasury; the default deps can't read it. */
  const treasuryAt = (price: number, sharePct = 20): RuleSnapshot => snapshot({ coins: [coin({ symbol: "SOL", sharePct, priceUsd: price }), coin({ symbol: "USDC", sharePct: 100 - sharePct, stable: true, priceUsd: 1 })] });
  const deps = { treasuries: treasuryRepo, rules: ruleRepo, snapshot: async (): Promise<RuleSnapshot> => Promise.reject(new Error("no snapshot")) };
  const target = { address: WALLET, network: "mainnet" as const };

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(treasuries);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  describe("RuleRepository", () => {
    it("add stores the rules, on by default; listByTreasury lists them", async () => {
      const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
      const added = await ruleRepo.add(t.id, [CAP, NEW_PAYEE]);
      expect(added).toHaveLength(2);
      expect(added[0]).toMatchObject({ treasuryId: t.id, text: CAP.text, check: CAP.check, enabled: true, addedBy: "thresh" });
      expect(added[0].createdAt).toBeInstanceOf(Date);
      expect((await ruleRepo.listByTreasury(t.id)).map((r) => r.text).sort()).toEqual([CAP.text, NEW_PAYEE.text].sort());
      expect(await ruleRepo.add(t.id, [])).toEqual([]);
    });

    describe("firing once: armed_at and the alert of the arm", () => {
      /** A stored rule_broken alert for the rule, read under this arm (facts.armedAt); null: an alert from before arms were recorded. */
      const brokenAlert = (treasuryId: string, ruleId: string, arm: string | null, over: Partial<typeof alerts.$inferInsert> = {}) =>
        db.insert(alerts).values({
          treasuryId,
          kind: "rule_broken",
          dedupeKey: `${treasuryId}:rule_broken:${ruleId}@${arm}:${Math.random()}`,
          title: "Rule broken",
          body: "SOL is past the level.",
          facts: { kind: "rule_broken", ruleId, ruleText: "x", now: "SOL $57.30", detail: "d", vote: null, turnedOff: true, ...(arm === null ? {} : { armedAt: arm }) },
          source: "Rule check · CoinGecko data",
          ...over,
        });
      /** The rule's arm as the watch tick reads it: the row through drizzle, then toISOString (see readRules). */
      const armOf = async (treasuryId: string, id: string) => (await ruleRepo.listByTreasury(treasuryId)).find((r) => r.id === id)!.armedAt.toISOString();
      const enabledOf = async (id: string) => (await db.select({ enabled: rules.enabled }).from(rules).where(eq(rules.id, id)))[0]?.enabled;

      it("a new rule is armed when saved (armed_at defaults to now), and nothing has fired for it: nothing to switch off", async () => {
        const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
        const before = Date.now();
        const [rule] = await ruleRepo.add(t.id, [CAP]);
        expect(rule.armedAt.getTime()).toBeGreaterThanOrEqual(before - 5_000);
        expect(rule.armedAt.getTime()).toBeLessThanOrEqual(Date.now() + 5_000);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]);
        expect(await enabledOf(rule.id)).toBe(true);
      });

      it("switches a rule off when a rule_broken alert carries its current arm; one of another arm, or with no arm, is ignored", async () => {
        const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
        const [rule] = await ruleRepo.add(t.id, [CAP]); // armed by the database clock, microseconds and all
        const arm = await armOf(t.id, rule.id);
        await brokenAlert(t.id, rule.id, "2020-01-01T10:00:00.000Z"); // an earlier arm's firing
        await brokenAlert(t.id, rule.id, null); // from before arms were recorded
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]);
        expect(await enabledOf(rule.id)).toBe(true);
        await brokenAlert(t.id, rule.id, arm);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([rule.id]);
        expect(await enabledOf(rule.id)).toBe(false);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]); // already off: no change
      });

      it("matches the arm to the millisecond as the tick reads it: Postgres's microseconds are dropped on both sides, never rounded", async () => {
        const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
        const [rule] = await ruleRepo.add(t.id, [CAP]);
        await db.update(rules).set({ armedAt: sql`'2026-12-06T10:00:00.123999Z'::timestamptz` }).where(eq(rules.id, rule.id));
        const arm = await armOf(t.id, rule.id);
        expect(arm).toBe("2026-12-06T10:00:00.123Z");
        await brokenAlert(t.id, rule.id, "2026-12-06T10:00:00.124Z"); // rounded: not this arm
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]);
        await brokenAlert(t.id, rule.id, arm);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([rule.id]);
      });

      it("ignores other alerts (another rule, another treasury, another kind) and rules it was not given", async () => {
        const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
        const other = await treasuryRepo.watch({ address: OTHER, network: "mainnet", kind: "wallet" });
        const [rule, sibling] = await ruleRepo.add(t.id, [CAP, NEW_PAYEE]);
        const [foreign] = await ruleRepo.add(other.id, [CAP]);
        const [ruleArm, siblingArm, foreignArm] = await Promise.all([armOf(t.id, rule.id), armOf(t.id, sibling.id), armOf(other.id, foreign.id)]);
        await brokenAlert(t.id, sibling.id, siblingArm); // the sibling's, not the rule's
        await brokenAlert(other.id, rule.id, ruleArm); // another treasury's alert naming this id
        await brokenAlert(t.id, rule.id, ruleArm, { kind: "rule_recovered", facts: { kind: "rule_recovered", ruleId: rule.id, armedAt: ruleArm } });
        await brokenAlert(other.id, foreign.id, foreignArm);
        expect(await ruleRepo.switchOffFired(t.id, [])).toEqual([]);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]); // the sibling fired, but was not asked about
        expect(await ruleRepo.switchOffFired(t.id, [foreign.id])).toEqual([]); // another treasury's rule
        expect(await enabledOf(foreign.id)).toBe(true);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id, sibling.id])).toEqual([sibling.id]);
        expect(await enabledOf(rule.id)).toBe(true);
      });

      it("an alert read under the arm before is not the new arm's firing, even when it is stored after the rule was turned on again", async () => {
        const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
        const [rule] = await ruleRepo.add(t.id, [CAP]);
        const before = await armOf(t.id, rule.id); // the tick reads the rule under this arm
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect((await ruleRepo.setEnabled(t.id, rule.id, true))?.enabled).toBe(true); // the member turns it on again: a new arm
        await brokenAlert(t.id, rule.id, before); // the tick stores its alert afterwards: made after the new armed_at
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]);
        expect(await enabledOf(rule.id)).toBe(true);
        await brokenAlert(t.id, rule.id, await armOf(t.id, rule.id)); // the new arm fires
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([rule.id]);
      });

      it("turning a rule on arms it again in the same UPDATE, so older alerts no longer count; turning it off leaves armed_at alone", async () => {
        const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
        const [rule] = await ruleRepo.add(t.id, [CAP]);
        const first = await armOf(t.id, rule.id);
        await brokenAlert(t.id, rule.id, first);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([rule.id]);
        const off = await ruleRepo.setEnabled(t.id, rule.id, false);
        expect(off?.armedAt.toISOString()).toBe(first);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const on = await ruleRepo.setEnabled(t.id, rule.id, true);
        expect(on?.enabled).toBe(true);
        expect(on?.armedAt.toISOString()).not.toBe(first);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]); // the first arm's alert no longer counts
        // A new crossing after re-arming counts again, once.
        await brokenAlert(t.id, rule.id, on!.armedAt.toISOString());
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([rule.id]);
        expect(await ruleRepo.switchOffFired(t.id, [rule.id])).toEqual([]);
      });
    });

    it("setEnabled and remove act only on that treasury's rule", async () => {
      const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
      const other = await treasuryRepo.watch({ address: OTHER, network: "mainnet", kind: "wallet" });
      const [rule] = await ruleRepo.add(t.id, [CAP]);

      expect(await ruleRepo.setEnabled(other.id, rule.id, false)).toBeNull();
      expect(await ruleRepo.setEnabled(t.id, rule.id, false)).toMatchObject({ id: rule.id, enabled: false });
      expect(await ruleRepo.remove(other.id, rule.id)).toBe(false);
      expect(await ruleRepo.remove(t.id, rule.id)).toBe(true);
      expect(await ruleRepo.listByTreasury(t.id)).toEqual([]);
    });

    it("listByTreasuries groups rules by treasury, empty lists included", async () => {
      const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
      const other = await treasuryRepo.watch({ address: OTHER, network: "mainnet", kind: "wallet" });
      await ruleRepo.add(t.id, [CAP, NEW_PAYEE]);
      const grouped = await ruleRepo.listByTreasuries([t.id, other.id]);
      expect(grouped.get(t.id)).toHaveLength(2);
      expect(grouped.get(other.id)).toEqual([]);
      expect(await ruleRepo.listByTreasuries([])).toEqual(new Map());
    });

    it("removing a treasury removes its rules (on delete cascade)", async () => {
      const t = await treasuryRepo.watch({ ...target, kind: "wallet" });
      await ruleRepo.add(t.id, [CAP]);
      await treasuryRepo.remove(WALLET, "mainnet");
      expect(await db.select().from(rules)).toEqual([]);
    });
  });

  describe("startWatching and rule changes", () => {
    const watch = (ruleInputs: { text: string; check: unknown; addedBy: "you" | "thresh" }[]) =>
      startWatching(deps, { ...target, kind: "squads_vault", multisigAddress: OTHER, rules: ruleInputs });

    it("saves the treasury with the default label and the ticked rules", async () => {
      const { treasury, added } = await watch([CAP, NEW_PAYEE]);
      expect(treasury).toMatchObject({ address: WALLET, kind: "squads_vault", multisigAddress: OTHER, label: "Pyth operations" });
      expect(added.map((r) => r.text)).toEqual([CAP.text, NEW_PAYEE.text]);
    });

    it("an address that is not a known public treasury gets the generic label", async () => {
      const { treasury } = await startWatching(deps, { ...target, address: OTHER, kind: "wallet", multisigAddress: null, rules: [] });
      expect(treasury.label).toBe("Treasury 3dnr…LTzc");
    });

    it("watching again keeps the label and adds only rules it does not have", async () => {
      await watch([CAP]);
      await db.update(treasuries).set({ label: "Ops" });
      const { treasury, added } = await watch([CAP, NEW_PAYEE, NEW_PAYEE]);
      expect(treasury.label).toBe("Ops");
      expect(added.map((r) => r.text)).toEqual([NEW_PAYEE.text]);
      expect(await ruleRepo.listByTreasury(treasury.id)).toHaveLength(2);
    });

    it("with no rules it still watches the treasury", async () => {
      const { treasury, added } = await watch([]);
      expect(added).toEqual([]);
      expect(await treasuryRepo.get(WALLET, "mainnet")).toMatchObject({ id: treasury.id });
    });

    it("refuses a check the page made up (does not parse, or a number its words lack) and saves nothing", async () => {
      await expect(watch([{ ...CAP, check: { version: 1, mode: "all", terms: [] } }])).rejects.toBeInstanceOf(RuleInputError);
      await expect(watch([{ ...CAP, text: "no single coin dominates" }])).rejects.toThrow("a number its words don't have");
      expect(await treasuryRepo.get(WALLET, "mainnet")).toBeNull();
    });

    it("a price-level rule is saved only while it holds on the treasury as read now, on the web path (user, 2026-12-06)", async () => {
      await watch([CAP]);
      const level = { version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }] };
      const save = (now: RuleSnapshot | null) =>
        addRule({ ...deps, snapshot: async () => (now ? now : Promise.reject(new Error("down"))) }, target, { text: "if SOL reaches $57", check: level, addedBy: "you" });
      await expect(save(treasuryAt(60))).rejects.toThrow("SOL is already $60, above $57");
      await expect(save(null)).rejects.toThrow("can't read SOL's current price");
      expect(await ruleRepo.listByTreasury((await treasuryRepo.get(WALLET, "mainnet"))!.id)).toHaveLength(1);
      await expect(addRule(deps, target, { text: "if SOL reaches $57", check: level, addedBy: "you" })).rejects.toBeInstanceOf(RuleInputError);
      expect((await save(treasuryAt(55))).enabled).toBe(true);
    });

    it("startWatching holds its price-level rules to the same check, before it watches anything", async () => {
      const level = { text: "if SOL reaches $57", check: { version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }] }, addedBy: "you" as const };
      const start = (now: RuleSnapshot) => startWatching({ ...deps, snapshot: async () => now }, { ...target, kind: "wallet", multisigAddress: null, rules: [level] });
      await expect(start(treasuryAt(60))).rejects.toThrow("SOL is already $60, above $57");
      expect(await treasuryRepo.get(WALLET, "mainnet")).toBeNull();
      expect((await start(treasuryAt(55))).added).toHaveLength(1);
    });

    it("setRuleEnabled won't turn a price-level rule on while the whole check would be broken at once, on the web path too (user, 2026-12-06)", async () => {
      await watch([CAP]);
      const level = { version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }] };
      const mixed = { version: 1, mode: "any", terms: [level.terms[0], { type: "metric", signal: "coin_share", coin: "SOL", op: "<=", threshold: 40 }] };
      const added = await addRule({ ...deps, snapshot: async () => treasuryAt(55) }, target, { text: "if SOL reaches $57", check: level, addedBy: "you" });
      const either = await addRule({ ...deps, snapshot: async () => treasuryAt(55) }, target, { text: "SOL under $57 or at most 40% of it", check: mixed, addedBy: "you" });
      await setRuleEnabled(deps, target, added.id, false);
      await setRuleEnabled(deps, target, either.id, false);
      const on = (id: string, now: RuleSnapshot | null) => setRuleEnabled({ ...deps, snapshot: async () => (now ? now : Promise.reject(new Error("down"))) }, target, id, true);
      await expect(on(added.id, treasuryAt(60))).rejects.toThrow("SOL is still above $57; change the level or wait until it's back under.");
      await expect(on(added.id, treasuryAt(60))).rejects.toBeInstanceOf(RuleInputError);
      await expect(on(added.id, null)).rejects.toThrow("can't turn this rule back on");
      // The mixed 'any' rule is broken only when the share fails too.
      await expect(on(either.id, treasuryAt(60, 100))).rejects.toThrow("SOL is still above $57");
      expect((await on(either.id, treasuryAt(60, 20))).enabled).toBe(true);
      expect((await ruleRepo.listByTreasury(added.treasuryId)).find((r) => r.id === added.id)?.enabled).toBe(false);
      expect((await on(added.id, treasuryAt(55))).enabled).toBe(true);
      // Turning off is never held back, and other rules turn on without a snapshot read.
      expect((await setRuleEnabled(deps, target, added.id, false)).enabled).toBe(false);
      const [cap] = await ruleRepo.listByTreasury(added.treasuryId).then((rows) => rows.filter((r) => r.text === CAP.text));
      await setRuleEnabled(deps, target, cap.id, false);
      expect((await setRuleEnabled(deps, target, cap.id, true)).enabled).toBe(true);
    });

    it("addRule, setRuleEnabled, deleteRule", async () => {
      await expect(addRule(deps, target, NEW_PAYEE)).rejects.toThrow("not watched yet");
      await watch([CAP]);
      const added = await addRule(deps, target, NEW_PAYEE);
      expect(added).toMatchObject({ text: NEW_PAYEE.text, addedBy: "you", enabled: true });
      await expect(addRule(deps, target, NEW_PAYEE)).rejects.toThrow("already has that rule");
      expect((await setRuleEnabled(deps, target, added.id, false)).enabled).toBe(false);
      await deleteRule(deps, target, added.id);
      await expect(deleteRule(deps, target, added.id)).rejects.toThrow("no longer exists");
    });
  });
});
