import { describe, expect, it } from "vitest";

import { detectRuleChanges, ruleAlertDraft, type RuleReading } from "@/features/watch/domain/detect-rule-changes";
import type { RuleStatus } from "@/features/rules/domain/evaluate";

const reading = (id: string, status: RuleStatus): RuleReading => ({ id, text: `Rule ${id}`, status, now: "SOL 55%", detail: "SOL's share of the treasury is 55%, past the 40% limit." });

describe("a price-level rule's alert", () => {
  it("records that the rule was switched off, on the break only", () => {
    const level = { ...reading("r", "broken"), oneShot: true };
    const broke = detectRuleChanges({ r: "ok" }, [level]).changes[0];
    expect(ruleAlertDraft("t", broke, null).facts).toMatchObject({ kind: "rule_broken", turnedOff: true });
    const back = detectRuleChanges({ r: "broken" }, [{ ...level, status: "ok" }]).changes[0];
    expect(ruleAlertDraft("t", back, null).facts).not.toHaveProperty("turnedOff");
    expect(ruleAlertDraft("t", detectRuleChanges({ r: "ok" }, [reading("r", "broken")]).changes[0], null).facts).not.toHaveProperty("turnedOff");
  });
});

describe("detectRuleChanges", () => {
  it.each<[RuleStatus | undefined, RuleStatus, string[]]>([
    ["ok", "broken", ["rule_broken"]],
    ["close", "broken", ["rule_broken"]],
    ["unknown", "broken", ["rule_broken"]],
    [undefined, "broken", ["rule_broken"]],
    ["broken", "broken", []],
    ["broken", "ok", ["rule_recovered"]],
    ["broken", "close", []],
    ["ok", "ok", []],
    ["ok", "close", []],
  ])("%s then %s gives %j", (before, now, kinds) => {
    const { changes } = detectRuleChanges(before ? { r: before } : {}, [reading("r", now)]);
    expect(changes.map((c) => c.kind)).toEqual(kinds);
  });

  it("keeps the last known status when a rule can't be read, so a data hiccup is not a recovery and not a second break", () => {
    const hiccup = detectRuleChanges({ r: "broken" }, [reading("r", "unknown")]);
    expect(hiccup.changes).toEqual([]);
    expect(hiccup.next).toEqual({ r: "broken" });
    expect(detectRuleChanges(hiccup.next, [reading("r", "broken")]).changes).toEqual([]);
    expect(detectRuleChanges({}, [reading("r", "unknown")]).next).toEqual({ r: "unknown" });
  });

  it("forgets rules that are gone or off", () => {
    expect(detectRuleChanges({ gone: "broken", r: "ok" }, [reading("r", "ok")]).next).toEqual({ r: "ok" });
  });

  it("makes a key from the rule and the stored time the change was measured from, not the clock", () => {
    const [change] = detectRuleChanges({ r: "ok" }, [reading("r", "broken")]).changes;
    const since = new Date("2026-12-04T09:55:00Z");
    const again = ruleAlertDraft("t1", change, since);
    expect(again.dedupeKey).toBe("t1:rule_broken:r:2026-12-04T09:55:00.000Z");
    expect(ruleAlertDraft("t1", change, since).dedupeKey).toBe(again.dedupeKey);
    expect(ruleAlertDraft("t1", change, null).dedupeKey).toBe("t1:rule_broken:r:first");
    expect(again).toMatchObject({ title: "Rule broken: Rule r", source: "Rule check · CoinGecko data", facts: { ruleId: "r", now: "SOL 55%", vote: null } });
  });
});
