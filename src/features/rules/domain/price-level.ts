import type { Check, MetricOp, MetricTerm } from "./check";
import { compare, evaluateCheck } from "./evaluate";
import { formatPrice } from "./format";
import { SIGNALS } from "./signals";
import { sharedTickerReason, type RuleSnapshot, type SnapshotHoldings } from "./snapshot";

/**
 * A price level ("if SOL reaches $57"): the USD price per coin, by ticker. null: the coin has no price (devnet
 * coins have none). "shared": two held tokens carry the ticker, so no price can stand for it. A ticker that is absent is not held.
 */
export type CoinPrices = ReadonlyMap<string, number | null | "shared">;

/** Pure: the prices of the coins a treasury holds. */
export function coinPricesFrom(holdings: SnapshotHoldings): CoinPrices {
  return new Map(holdings.coins.map((c) => [c.symbol, c.tickerShared ? "shared" : c.priceUsd]));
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

/** What a compile knows of the treasury: a full rule snapshot, null (it could not be read: refuse), or "later" (not read here, the rule is checked again where it is). */
export type SnapshotNow = RuleSnapshot | null | "later";

/** What is being done with the rule, for the words of a refusal. */
export type LevelPurpose = "set" | "turn on";

/** Why a price level can't be used: no price to compare with (or none that stands for the ticker), so whether it is already broken is unknown. */
export function priceUnknownReason(coin: string, reading: number | null | "shared" | undefined = null, purpose: LevelPurpose = "set"): string {
  if (reading === "shared") return sharedTickerReason(coin);
  const doing = purpose === "set" ? "set a price level for it" : "turn this rule back on";
  return `Thresh can't read ${coin}'s current price right now (devnet coins have none), so it can't ${doing}.`;
}

/** The way a "reaches $X" level goes from the price now, or why it can't be set. */
export function resolveReaches(coin: string, level: number, prices: CoinPrices | null | undefined): { op: MetricOp } | { reason: string } {
  const price = prices?.get(coin);
  if (typeof price !== "number") return { reason: priceUnknownReason(coin, price) };
  const op = reachesOp(price, level);
  return op ? { op } : { reason: `${coin} is already at ${formatPrice(price)}, so there is no level left to reach.` };
}

/** A price-level term with its coin (the check schema makes them one coin each). */
const levelTerms = (check: Check): (MetricTerm & { coin: string })[] =>
  check.terms.filter((t): t is MetricTerm & { coin: string } => t.type === "metric" && SIGNALS[t.signal].priceLevel === true && t.coin !== undefined);

/** A price level the price is past: where the price is and the level it is past. */
export type PastLevel = { coin: string; price: number; op: MetricOp; level: number };

/**
 * Where a check holding a price level stands on a full rule snapshot, the same one the watch tick reads: "unknown" with
 * a reason when a level's price can't be read (or the snapshot can't), or "broken" when the COMPLETE check, with its
 * mode and every term, is broken now (decided by the evaluator). A price level the price is past is named in `past`.
 * null when the check holds, or can't be told (an unread term that might still hold it). A check with no price level: null.
 */
export function levelStanding(
  check: Check,
  snapshot: RuleSnapshot | null,
  purpose: LevelPurpose,
): { unknown: string } | { broken: { past: PastLevel | null; detail: string } } | null {
  const levels = levelTerms(check);
  if (levels.length === 0) return null;
  const prices = snapshot ? coinPricesOf(snapshot) : null;
  for (const term of levels) {
    const price = prices?.get(term.coin);
    if (typeof price !== "number") return { unknown: priceUnknownReason(term.coin, price, purpose) };
  }
  if (!snapshot) return null;
  const result = evaluateCheck(check, snapshot);
  if (result.status !== "broken") return null;
  const failing = levels.find((t) => !compare(prices?.get(t.coin) as number, t.op, t.threshold));
  const past = failing ? { coin: failing.coin, price: prices?.get(failing.coin) as number, op: failing.op, level: failing.threshold } : null;
  return { broken: { past, detail: result.detail } };
}

const sideOf = (price: number, level: number) => (price > level ? "above" : price < level ? "below" : "at");

/**
 * Why a check holding a price level cannot be a rule now: a price can't be read, or the whole check is already broken
 * (a rule that is broken when it is made would only fire at once). null when fine, or when the snapshot is for later.
 */
export function priceLevelRefusal(check: Check, snapshot: SnapshotNow): string | null {
  if (snapshot === "later") return null;
  const standing = levelStanding(check, snapshot, "set");
  if (!standing) return null;
  if ("unknown" in standing) return standing.unknown;
  const { past, detail } = standing.broken;
  const tail = "this rule would break at once, so there is nothing to wait for.";
  return past ? `${past.coin} is already ${formatPrice(past.price)}, ${sideOf(past.price, past.level)} ${formatPrice(past.level)}: ${tail}` : `${detail} ${capitalize(tail)}`;
}

/** Why a price-level rule can't be turned back on: it would be broken at once ("SOL is still above $57; change the level or wait until it's back under"). null when it may be turned on. */
export function reEnableRefusal(check: Check, snapshot: RuleSnapshot | null): string | null {
  const standing = levelStanding(check, snapshot, "turn on");
  if (!standing) return null;
  if ("unknown" in standing) return standing.unknown;
  const { past, detail } = standing.broken;
  if (!past) return `${detail} Wait until the rule holds again before turning it on.`;
  const back = past.op === "<" || past.op === "<=" ? "under" : "over";
  return `${past.coin} is still ${sideOf(past.price, past.level)} ${formatPrice(past.level)}; change the level or wait until it's back ${back}.`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
