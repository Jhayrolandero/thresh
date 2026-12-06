import type { RuleStatus } from "@/features/rules/domain/evaluate";

import { SOURCE_RULES, type AlertDraft, type RuleFacts } from "./alert";

/** One enabled rule as it reads now. */
export type RuleReading = {
  id: string;
  text: string;
  status: RuleStatus;
  now: string;
  detail: string;
  /** A price-level rule: when it breaks it is switched off after its alert (see SignalSpec.priceLevel). */
  oneShot?: boolean;
};

/** What the last tick saw of each rule, by rule id. */
export type RuleStatuses = Record<string, RuleStatus>;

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
    const before: RuleStatus = previous[reading.id] ?? "unknown";
    if (reading.status === "unknown") {
      next[reading.id] = before;
      continue;
    }
    if (reading.status === "broken" && before !== "broken") changes.push({ kind: "rule_broken", reading });
    if (reading.status === "ok" && before === "broken") changes.push({ kind: "rule_recovered", reading });
    next[reading.id] = reading.status;
  }
  return { changes, next };
}

/**
 * The alert for a change. Its key names the rule and the time of the last tick
 * the change was measured from (stored state, not the clock), so a tick that is
 * run again from the same state makes the same key and no second alert.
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
    ...(kind === "rule_broken" && reading.oneShot ? { turnedOff: true as const } : {}),
  };
  return {
    kind,
    dedupeKey: `${treasuryId}:${kind}:${reading.id}:${since ? since.toISOString() : "first"}`,
    title: kind === "rule_broken" ? `Rule broken: ${reading.text}` : `Back to OK: ${reading.text}`,
    facts,
    source: SOURCE_RULES,
    squadDraftId: null,
  };
}
