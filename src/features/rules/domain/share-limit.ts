import { ANY_COIN } from "./signals";
import type { Check } from "./check";

/** A rule that caps one coin's share of the treasury: the coin (null for "any coin") and the limit in percent. */
export type ShareLimit = { asset: string | null; limitPct: number };

/**
 * The limit of a share rule, from its check: exactly one coin_share term with an upper bound (< or <=). Any other
 * rule (price levels, payments, several terms, a floor) is not one, so null: its words and alerts stay as they are.
 */
export function shareLimitOf(check: Check): ShareLimit | null {
  if (check.terms.length !== 1) return null;
  const [term] = check.terms;
  if (term.type !== "metric" || term.signal !== "coin_share" || (term.op !== "<" && term.op !== "<=")) return null;
  const coin = term.coin && term.coin.toLowerCase() !== ANY_COIN ? term.coin.toUpperCase() : null;
  return { asset: coin, limitPct: term.threshold };
}
