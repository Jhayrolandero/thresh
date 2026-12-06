import { compare } from "./evaluate";
import { formatPrice } from "./format";
import type { Check, MetricOp } from "./check";
import { SIGNALS } from "./signals";
import type { RuleSnapshot, SnapshotHoldings } from "./snapshot";

/**
 * A price level ("if SOL reaches $57"): the USD price per coin, by ticker. A coin maps to null when it has no
 * price (devnet coins have none). A ticker that is absent is not held.
 */
export type CoinPrices = ReadonlyMap<string, number | null>;

/** Pure: the prices of the coins a treasury holds. */
export function coinPricesFrom(holdings: SnapshotHoldings): CoinPrices {
  return new Map(holdings.coins.map((c) => [c.symbol, c.priceUsd]));
}

/** Pure: the prices of the coins a snapshot holds; null when the holdings could not be read. */
export function coinPricesOf(snapshot: RuleSnapshot): CoinPrices | null {
  return snapshot.holdings.status === "ok" ? coinPricesFrom(snapshot.holdings.data) : null;
}

/**
 * "Reaches $X" has no direction of its own: it is the way the price has to go from where it is now.
 * Below the level it holds while the price stays under it (breaks at the level or above); above it,
 * while it stays over (breaks at the level or below). null: the price is exactly on the level, so it has not got to go anywhere.
 */
export function reachesOp(current: number, level: number): Extract<MetricOp, "<" | ">"> | null {
  if (current < level) return "<";
  if (current > level) return ">";
  return null;
}

/** Why a level the price is already past cannot be a rule ("SOL is already $57.30, above $57"); null when the rule holds now. */
export function alreadyPastReason(coin: string, price: number, op: MetricOp, level: number): string | null {
  if (compare(price, op, level)) return null;
  const side = price > level ? "above" : price < level ? "below" : "at";
  return `${coin} is already ${formatPrice(price)}, ${side} ${formatPrice(level)}: this rule would break at once, so there is nothing to wait for.`;
}

/** What a compile knows of prices: the readings, null (they could not be read: refuse), or "later" (not read here, the rule is checked again where they are). */
export type PricesNow = CoinPrices | null | "later";

/** Why a price level cannot be set: no price to compare with, so whether it is already broken is unknown. */
export const priceUnknownReason = (coin: string): string =>
  `Thresh can't read ${coin}'s current price right now (devnet coins have none), so it can't set a price level for it.`;

/** The way a "reaches $X" level goes from the price now, or why it can't be set. */
export function resolveReaches(coin: string, level: number, prices: CoinPrices | null | undefined): { op: MetricOp } | { reason: string } {
  const price = prices?.get(coin);
  if (price === null || price === undefined) return { reason: priceUnknownReason(coin) };
  const op = reachesOp(price, level);
  return op ? { op } : { reason: `${coin} is already at ${formatPrice(price)}, so there is no level left to reach.` };
}

/**
 * Why a check holding a price level cannot be a rule now: its price is unknown, or already past the level
 * (a rule that is broken when it is made would only fire at once). null when fine, or when prices are for later.
 */
export function priceLevelRefusal(check: Check, prices: PricesNow): string | null {
  if (prices === "later") return null;
  for (const term of check.terms) {
    if (term.type !== "metric" || !SIGNALS[term.signal].priceLevel || !term.coin) continue;
    const price = prices?.get(term.coin);
    if (price === null || price === undefined) return priceUnknownReason(term.coin);
    const past = alreadyPastReason(term.coin, price, term.op, term.threshold);
    if (past) return past;
  }
  return null;
}
