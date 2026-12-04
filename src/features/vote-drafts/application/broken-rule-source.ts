import { parseCheck, type Check } from "@/features/rules/domain/check";
import { evaluateCheck } from "@/features/rules/domain/evaluate";
import type { Rule } from "@/features/rules/domain/rule";
import { SIGNALS } from "@/features/rules/domain/signals";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";

import type { BrokenRuleInput, ShareCapFact, StableFloorFact } from "../domain/broken-rule";

export type BrokenRuleResult = { ok: true; input: BrokenRuleInput } | { ok: false; reason: string };

/**
 * A stored rule checked now, as the drafter's input: only a rule that is on
 * and broken on this snapshot can get a vote. Pure.
 */
export function brokenRuleInput(rule: Rule, snapshot: RuleSnapshot): BrokenRuleResult {
  if (!rule.enabled) return { ok: false, reason: "This rule is off, so it isn't checked and gets no vote." };
  const parsed = parseCheck(rule.check);
  if (!parsed.ok) return { ok: false, reason: "This rule's stored check can't be read, so it gets no vote." };
  const result = evaluateCheck(parsed.check, snapshot);
  if (result.status !== "broken") return { ok: false, reason: `This rule isn't broken right now (${result.status}), so there is nothing to draft.` };
  return {
    ok: true,
    input: {
      ruleId: rule.id,
      ruleText: rule.text,
      now: result.now,
      shareCap: shareCapFact(parsed.check, snapshot),
      stableFloor: stableFloorFact(parsed.check, snapshot),
      onBreak: parsed.check.onBreak ?? null,
    },
  };
}

/**
 * The coin share cap a check broke, with the share now: a metric term on
 * coin_share with an upper limit (< or <=) whose reading is past it. For
 * "any" coin the reading names the worst coin. Null when the check has none.
 */
export function shareCapFact(check: Check, snapshot: RuleSnapshot): ShareCapFact | null {
  for (const term of check.terms) {
    if (term.type !== "metric" || term.signal !== "coin_share" || (term.op !== "<" && term.op !== "<=")) continue;
    const reading = SIGNALS.coin_share.read(snapshot, term, "upper");
    if ("unknown" in reading || !reading.subject) continue;
    const over = term.op === "<" ? reading.value >= term.threshold : reading.value > term.threshold;
    if (over) return { coin: reading.subject, sharePct: reading.value, limitPct: term.threshold };
  }
  return null;
}

/**
 * The stablecoin minimum a check broke, with the share now: a metric term on
 * stable_share with a lower limit (> or >=) whose reading is under it. Null
 * when the check has none.
 */
export function stableFloorFact(check: Check, snapshot: RuleSnapshot): StableFloorFact | null {
  for (const term of check.terms) {
    if (term.type !== "metric" || term.signal !== "stable_share" || (term.op !== ">" && term.op !== ">=")) continue;
    const reading = SIGNALS.stable_share.read(snapshot, term, "lower");
    if ("unknown" in reading) continue;
    const under = term.op === ">" ? reading.value <= term.threshold : reading.value < term.threshold;
    if (under) return { sharePct: reading.value, minPct: term.threshold };
  }
  return null;
}
