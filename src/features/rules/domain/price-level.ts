import type { Check, MetricOp, MetricTerm } from "./check";
import { compare, evaluateCheck } from "./evaluate";
import { formatPrice } from "./format";
import { SIGNALS } from "./signals";
import { known, sharedTickerReason, unknown, type RuleSnapshot, type SnapshotHoldings } from "./snapshot";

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

/** What a compile knows of prices: the readings, null (they could not be read: refuse), or "later" (not read here, the rule is checked again where they are). */
export type PricesNow = CoinPrices | null | "later";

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

/** Only the prices, as a snapshot the evaluator can read (every other reading in it is unknown). */
function priceSnapshot(prices: CoinPrices): RuleSnapshot {
  const coins = [...prices].flatMap(([symbol, priceUsd]) =>
    typeof priceUsd === "number" ? [{ symbol, valueUsd: 0, priceUsd, sharePct: 0, stable: false, change24hPct: null }] : [],
  );
  return {
    fetchedAt: 0,
    holdings: known({ totalValueUsd: 0, holdingCount: coins.length, stableValueUsd: 0, stableSharePct: 0, change24hPct: null, coins }),
    history: unknown("Only prices are read here."),
    payments: unknown("Only prices are read here."),
  };
}

/** A price level the price is already past: where the price is and the level it is past. */
export type PastLevel = { coin: string; price: number; op: MetricOp; level: number };

/**
 * Where a check with price levels stands on the prices now: "unknown" with a reason when a price can't be read, a
 * PastLevel when the check as a whole is broken by its price levels alone (decided by the evaluator with the check's mode:
 * "all" is broken when any level fails; "any" only when every term is a level and all fail, as other terms are not read here), else null.
 */
export function levelStanding(check: Check, prices: CoinPrices | null, purpose: LevelPurpose): { unknown: string } | { past: PastLevel } | null {
  const levels = levelTerms(check);
  for (const term of levels) {
    const price = prices?.get(term.coin);
    if (typeof price !== "number") return { unknown: priceUnknownReason(term.coin, price, purpose) };
  }
  if (levels.length === 0 || !prices) return null;
  if (check.mode === "any" && levels.length < check.terms.length) return null;
  const pricesOnly: Check = { version: check.version, mode: check.mode, terms: levels };
  if (evaluateCheck(pricesOnly, priceSnapshot(prices)).status !== "broken") return null;
  const failing = levels.find((t) => !compare(prices.get(t.coin) as number, t.op, t.threshold)) as (typeof levels)[number];
  return { past: { coin: failing.coin, price: prices.get(failing.coin) as number, op: failing.op, level: failing.threshold } };
}

const sideOf = (price: number, level: number) => (price > level ? "above" : price < level ? "below" : "at");

/**
 * Why a check holding a price level cannot be a rule now: its price is unknown, or the check is already broken by it
 * (a rule that is broken when it is made would only fire at once). null when fine, or when prices are for later.
 */
export function priceLevelRefusal(check: Check, prices: PricesNow): string | null {
  if (prices === "later") return null;
  const standing = levelStanding(check, prices, "set");
  if (!standing) return null;
  if ("unknown" in standing) return standing.unknown;
  const { coin, price, level } = standing.past;
  return `${coin} is already ${formatPrice(price)}, ${sideOf(price, level)} ${formatPrice(level)}: this rule would break at once, so there is nothing to wait for.`;
}

/** Why a price-level rule can't be turned back on: it would be broken at once ("SOL is still above $57; change the level or wait until it's back under"). null when it may be turned on. */
export function reEnableRefusal(check: Check, prices: CoinPrices | null): string | null {
  const standing = levelStanding(check, prices, "turn on");
  if (!standing) return null;
  if ("unknown" in standing) return standing.unknown;
  const { coin, price, level, op } = standing.past;
  const back = op === "<" || op === "<=" ? "under" : "over";
  return `${coin} is still ${sideOf(price, level)} ${formatPrice(level)}; change the level or wait until it's back ${back}.`;
}
