import { describe, expect, it } from "vitest";

import { detectRuleChanges, forgetRules, ruleAlertDraft, ruleStatusKey, type RuleReading } from "@/features/watch/domain/detect-rule-changes";
import type { RuleStatus } from "@/features/rules/domain/evaluate";

const reading = (id: string, status: RuleStatus): RuleReading => ({ id, text: `Rule ${id}`, status, now: "SOL 55%", detail: "SOL's share of the treasury is 55%, past the 40% limit." });

const ARM = "2026-12-06T10:00:00.000Z";
const LATER_ARM = "2026-12-06T11:00:00.000Z";
const level = (status: RuleStatus, armedAt = ARM): RuleReading => ({ ...reading("r", status), oneShot: { armedAt } });

describe("a price-level rule's alert", () => {
  it("records that the rule was switched off, on the break only", () => {
    const broke = detectRuleChanges({ [`r@${ARM}`]: "ok" }, [level("broken")]).changes[0];
    expect(ruleAlertDraft("t", broke, null).facts).toMatchObject({ kind: "rule_broken", turnedOff: true, armedAt: ARM });
    const back = detectRuleChanges({ [`r@${ARM}`]: "broken" }, [level("ok")]).changes[0];
    expect(ruleAlertDraft("t", back, null).facts).not.toHaveProperty("turnedOff");
    const plain = ruleAlertDraft("t", detectRuleChanges({ r: "ok" }, [reading("r", "broken")]).changes[0], null).facts;
    expect(plain).not.toHaveProperty("turnedOff");
    expect(plain).not.toHaveProperty("armedAt");
  });

  it("is keyed and tracked under the rule's arm, so the same baseline time after turning it on again makes a new key", () => {
    const since = new Date("2026-12-06T10:30:00Z");
    const [first] = detectRuleChanges({}, [level("broken")]).changes;
    const [again] = detectRuleChanges({}, [level("broken", LATER_ARM)]).changes;
    expect(ruleAlertDraft("t1", first, since).dedupeKey).toBe(`t1:rule_broken:r@${ARM}:2026-12-06T10:30:00.000Z`);
    expect(ruleAlertDraft("t1", again, since).dedupeKey).toBe(`t1:rule_broken:r@${LATER_ARM}:2026-12-06T10:30:00.000Z`);
    expect(detectRuleChanges({}, [level("ok")]).next).toEqual({ [`r@${ARM}`]: "ok" });
  });

  it("does not carry a status from the arm before: turned on again, broken is a new break", () => {
    const { changes, next } = detectRuleChanges({ [`r@${ARM}`]: "broken" }, [level("broken", LATER_ARM)]);
    expect(changes.map((c) => c.kind)).toEqual(["rule_broken"]);
    expect(next).toEqual({ [`r@${LATER_ARM}`]: "broken" });
    // Under the same arm it is a state, not an event.
    expect(detectRuleChanges(next, [level("broken", LATER_ARM)]).changes).toEqual([]);
  });

  it("other rules keep the bare id as their key", () => {
    expect(ruleStatusKey(reading("r", "ok"))).toBe("r");
    expect(ruleStatusKey(level("ok"))).toBe(`r@${ARM}`);
  });

  it("forgetRules drops every arm of the given rules and nothing else", () => {
    const statuses = { [`r@${ARM}`]: "ok" as const, [`r@${LATER_ARM}`]: "broken" as const, r2: "broken" as const, [`r3@${ARM}`]: "ok" as const };
    expect(forgetRules(statuses, ["r"])).toEqual({ r2: "broken", [`r3@${ARM}`]: "ok" });
    expect(forgetRules(statuses, [])).toEqual(statuses);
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
