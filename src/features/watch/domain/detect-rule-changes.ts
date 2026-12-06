import type { RuleStatus } from "@/features/rules/domain/evaluate";

import { SOURCE_RULES, type AlertDraft, type RuleFacts } from "./alert";

/** One enabled rule as it reads now. */
export type RuleReading = {
  id: string;
  text: string;
  status: RuleStatus;
  now: string;
  detail: string;
  /** A share rule's limit in percent (keep SOL at or below 65%); absent for any other rule. */
  limitPct?: number;
  /**
   * A price-level rule: when it breaks it is switched off after its alert (see SignalSpec.priceLevel). armedAt is its
   * arm (rules.armed_at, ISO): each time the rule is turned on it is tracked and alerted as new, never from the arm before.
   */
  oneShot?: { armedAt: string };
};

/** What the last tick saw of each rule, by ruleStatusKey. */
export type RuleStatuses = Record<string, RuleStatus>;

/**
 * Where a rule's status is kept, and what its alert keys name: the rule id, plus the arm for a price-level rule. A status
 * or an alert from an earlier arm is then not this arm's, so a tick that died before saving its baseline can't hide a new
 * crossing after the rule is turned on again (same baseline time, same key, no alert). Other rules keep the bare id.
 */
export const ruleStatusKey = (reading: Pick<RuleReading, "id" | "oneShot">): string => (reading.oneShot ? `${reading.id}@${reading.oneShot.armedAt}` : reading.id);

/** Pure: the statuses without those of these rules (every arm of each). */
export function forgetRules(statuses: RuleStatuses, ids: readonly string[]): RuleStatuses {
  const gone = new Set(ids);
  return Object.fromEntries(Object.entries(statuses).filter(([key]) => !gone.has(key.split("@")[0])));
}

export type RuleChange = { kind: "rule_broken" | "rule_recovered"; reading: RuleReading };

/**
 * Pure: the rules that changed state since the last tick. A rule broke when
 * it is broken now and was not before (a rule never seen counts as before:
 * "unknown"); it came back when it was broken and is ok now. A rule that can't
 * be read right now ("unknown") keeps its last known status, so a data hiccup
 * is neither a recovery nor a second break. Returns the statuses to store.
 */
export function detectRuleChanges(previous: RuleStatuses, readings: RuleReading[]): { changes: RuleChange[]; next: RuleStatuses } {
  const changes: RuleChange[] = [];
  const next: RuleStatuses = {};
  for (const reading of readings) {
    const key = ruleStatusKey(reading);
    const before: RuleStatus = previous[key] ?? "unknown";
    if (reading.status === "unknown") {
      next[key] = before;
      continue;
    }
    if (reading.status === "broken" && before !== "broken") changes.push({ kind: "rule_broken", reading });
    if (reading.status === "ok" && before === "broken") changes.push({ kind: "rule_recovered", reading });
    next[key] = reading.status;
  }
  return { changes, next };
}

/**
 * The alert for a change. Its key names the rule (with its arm, for a price-level
 * rule: see ruleStatusKey) and the time of the last tick the change was measured
 * from (stored state, not the clock), so a tick that is run again from the same
 * state makes the same key and no second alert.
 */
export function ruleAlertDraft(treasuryId: string, change: RuleChange, since: Date | null): AlertDraft {
  const { reading, kind } = change;
  const facts: RuleFacts = {
    kind,
    ruleId: reading.id,
    ruleText: reading.text,
    now: reading.now,
    detail: reading.detail,
    vote: null,
    ...(kind === "rule_broken" && reading.limitPct !== undefined ? { limit: reading.limitPct } : {}),
    ...(kind === "rule_broken" && reading.oneShot ? { turnedOff: true as const } : {}),
    ...(reading.oneShot ? { armedAt: reading.oneShot.armedAt } : {}),
  };
  return {
    kind,
    dedupeKey: `${treasuryId}:${kind}:${ruleStatusKey(reading)}:${since ? since.toISOString() : "first"}`,
    title: kind === "rule_broken" ? `Rule broken: ${reading.text}` : `Back to OK: ${reading.text}`,
    facts,
    source: SOURCE_RULES,
    squadDraftId: null,
  };
}
