import type { PoolDepth } from "./pool-depth";

/** The pool with the most liquidity; pools without a liquidity figure are ignored. */
export function deepestPool(pools: PoolDepth[]): (PoolDepth & { liquidityUsd: number }) | null {
  let best: (PoolDepth & { liquidityUsd: number }) | null = null;
  for (const pool of pools) {
    if (pool.liquidityUsd === null || pool.liquidityUsd <= 0) continue;
    if (!best || pool.liquidityUsd > best.liquidityUsd) best = { ...pool, liquidityUsd: pool.liquidityUsd };
  }
  return best;
}

/**
 * Our simple estimate of the price impact of selling `sellValueUsd` into a
 * pool: amount / (2 x pool liquidity), in percent, never above 100.
 */
export function priceImpactPct(sellValueUsd: number, poolLiquidityUsd: number): number {
  if (poolLiquidityUsd <= 0) return 100;
  return Math.min(100, (sellValueUsd / (2 * poolLiquidityUsd)) * 100);
}

export type SellInput = {
  tokenAddress: string;
  /** The coin as the page names it (its symbol). */
  label: string;
  valueUsd: number;
  /** Dollar stablecoins are already dollars: selling them costs nothing. */
  stable: boolean;
  /** The pools found for the coin; null when they were not looked up or the lookup failed. */
  pools: PoolDepth[] | null;
};

export type SellCost = {
  costUsd: number;
  /** Of the value that has pool data. */
  costPct: number;
  /** Coins counted, out of the coins that have a value. */
  coins: { counted: number; of: number };
  /** Share of the total value the estimate covers. */
  coveredSharePct: number;
  /** What selling would return, of the value covered: its value less the cost, in dollars and percent. */
  backUsd: number;
  backPct: number;
  /** The largest coins that have pool data and are not stablecoins, with the cost of selling each one alone. */
  byCoin: { tokenAddress: string; label: string; valueUsd: number; costPct: number }[];
};

/** Coins listed in SellCost.byCoin. */
export const SELL_COST_COINS_LISTED = 3;

/**
 * Price impact of selling every coin at once, each into its deepest pool,
 * summed. Null when no coin that is not a stablecoin has pool data: there is
 * nothing to base an estimate on.
 */
export function sellEverythingCost(inputs: SellInput[], totalValueUsd: number): SellCost | null {
  const valued = inputs.filter((i) => i.valueUsd > 0);
  let costUsd = 0;
  let coveredUsd = 0;
  let counted = 0;
  let poolBacked = 0;
  const byCoin: SellCost["byCoin"] = [];
  for (const input of valued) {
    if (input.stable) {
      coveredUsd += input.valueUsd;
      counted += 1;
      continue;
    }
    const pool = input.pools ? deepestPool(input.pools) : null;
    if (!pool) continue;
    const impactPct = priceImpactPct(input.valueUsd, pool.liquidityUsd);
    costUsd += input.valueUsd * (impactPct / 100);
    byCoin.push({ tokenAddress: input.tokenAddress, label: input.label, valueUsd: input.valueUsd, costPct: impactPct });
    coveredUsd += input.valueUsd;
    counted += 1;
    poolBacked += 1;
  }
  const hasVolatile = valued.some((i) => !i.stable);
  if (hasVolatile && poolBacked === 0) return null;
  if (coveredUsd === 0) return null;
  return {
    costUsd,
    costPct: (costUsd / coveredUsd) * 100,
    coins: { counted, of: valued.length },
    coveredSharePct: totalValueUsd > 0 ? Math.min(100, (coveredUsd / totalValueUsd) * 100) : 0,
    backUsd: coveredUsd - costUsd,
    backPct: 100 - (costUsd / coveredUsd) * 100,
    byCoin: byCoin.sort((a, b) => b.valueUsd - a.valueUsd).slice(0, SELL_COST_COINS_LISTED),
  };
}
