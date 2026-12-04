import type { PricePoint } from "./price";

export const RANGES = ["7D", "30D", "90D"] as const;
export type Range = (typeof RANGES)[number];
export const RANGE_DAYS: Record<Range, number> = { "7D": 7, "30D": 30, "90D": 90 };

const DAY_MS = 24 * 60 * 60 * 1000;
/** Points per chart: enough for a smooth line, small enough to send to the browser. */
export const SERIES_POINTS = 90;
/** A coin whose history starts later than this after the range start is left out of that range. */
const START_TOLERANCE_MS = DAY_MS;

/** One coin we hold: how much, what it is worth now, and its price history. */
export type CoinHistory = { amount: number; valueUsd: number; prices: PricePoint[] };

export type ValuePoint = { t: number; v: number };

export type ValueSeries = {
  points: ValuePoint[];
  /** First to last point, in percent. */
  changePct: number | null;
  /** Coins in the line, out of the coins asked for, and their share of today's value. */
  coverage: { coins: number; of: number; sharePct: number };
};

/**
 * Today's holdings valued at past prices: for each point on a shared time
 * grid, the sum of amount x the coin's price at that time (last known price).
 * It is an estimate: it ignores what was bought or sold in the period.
 * Coins whose history does not reach the start of the range are left out of
 * that range (counting them as zero would invent a rise); coverage says how
 * much of today's value the line covers. Null when no coin has enough history.
 */
export function valueSeries(
  coins: CoinHistory[],
  { endMs, days, totalValueUsd }: { endMs: number; days: number; totalValueUsd: number },
): ValueSeries | null {
  const startMs = endMs - days * DAY_MS;
  const usable = coins
    .map((coin) => ({ ...coin, prices: [...coin.prices].sort((a, b) => a.timestamp - b.timestamp) }))
    .filter((coin) => coin.prices.length > 1 && coin.prices[0].timestamp <= startMs + START_TOLERANCE_MS);
  if (usable.length === 0) return null;

  const step = (endMs - startMs) / (SERIES_POINTS - 1);
  const cursors = usable.map(() => 0);
  const points: ValuePoint[] = [];
  for (let i = 0; i < SERIES_POINTS; i++) {
    const t = startMs + step * i;
    let v = 0;
    usable.forEach((coin, c) => {
      // Advance to the last price at or before t (grid times only go up).
      while (cursors[c] + 1 < coin.prices.length && coin.prices[cursors[c] + 1].timestamp <= t) cursors[c]++;
      v += coin.amount * coin.prices[cursors[c]].priceUsd;
    });
    points.push({ t, v });
  }

  const first = points[0].v;
  const coveredUsd = usable.reduce((sum, coin) => sum + coin.valueUsd, 0);
  return {
    points,
    changePct: first > 0 ? ((points[points.length - 1].v - first) / first) * 100 : null,
    coverage: {
      coins: usable.length,
      of: coins.length,
      sharePct: totalValueUsd > 0 ? Math.min(100, (coveredUsd / totalValueUsd) * 100) : 0,
    },
  };
}
