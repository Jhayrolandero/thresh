import type { Check } from "./check";

/** Who added a rule: the member ("you": typed it, or wrote it in their message) or Thresh (a starter suggestion). */
export const RULE_AUTHORS = ["you", "thresh"] as const;
export type RuleAuthor = (typeof RULE_AUTHORS)[number];

/** A stored rule: the member's own words and the check they were compiled into. */
export type Rule = {
  id: string;
  treasuryId: string;
  /** In the member's own words; the rule's title. */
  text: string;
  /** The compiled check, as stored (versioned JSON): parse it before use. */
  check: unknown;
  enabled: boolean;
  addedBy: RuleAuthor;
  createdAt: Date;
  /** When the rule was last armed (saved, or turned on): a price-level rule that has fired under this arm is switched off. */
  armedAt: Date;
};

/** A rule ready to save. */
export type RuleDraft = { text: string; check: Check; addedBy: RuleAuthor };

/**
 * Two checks are the same rule when their JSON is equal (both are parsed and
 * normalised). Keys are compared sorted: Postgres jsonb does not keep key order.
 */
export function sameCheck(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) : v,
  );
}
