import type { SwapAction } from "./swap-action";

/**
 * What the drafter needs from a broken rule. Built from the rules feature's
 * stored rule and its evaluation (see application/broken-rule-source.ts), so
 * drafting itself does not depend on how rules are stored or checked.
 */
export type BrokenRuleInput = {
  /** The stored rule's id; null for a draft that is not tied to a rule (the draft-check script). */
  ruleId: string | null;
  /** The rule in the member's own words. */
  ruleText: string;
  /** The reading that broke it, as the Rules tab shows it ("SOL 55%"). */
  now: string;
  /** A coin share cap the rule broke, when it has one: lets the draft be sized. */
  shareCap: ShareCapFact | null;
  /** A stablecoin share minimum the rule broke, when it has one (mainnet swap sizing). */
  stableFloor?: StableFloorFact | null;
  /** The rule's own action on a break, when the member gave one: it wins over the default sizing (mainnet only). */
  onBreak?: SwapAction | null;
};

/** A coin's share of the treasury went over a cap: share now and the cap, both in percent (0-100). */
export type ShareCapFact = { coin: string; sharePct: number; limitPct: number };

/** The stablecoin share fell under a minimum: share now and the minimum, both in percent (0-100). */
export type StableFloorFact = { sharePct: number; minPct: number };
