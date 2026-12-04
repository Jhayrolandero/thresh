import { describe, expect, it } from "vitest";

import type { PoolDepth } from "@/features/treasury/domain/pool-depth";
import { deepestPool, priceImpactPct, sellEverythingCost } from "@/features/treasury/domain/sell-cost";

import { fixture } from "../data/coingecko/fake-fetch";
import { toPoolDepths, tokenPoolsDto } from "@/features/treasury/data/coingecko/dto/pools";

const pool = (liquidityUsd: number | null, name = "pool"): PoolDepth => ({
  poolAddress: name,
  name,
  dexId: null,
  liquidityUsd,
  volume24hUsd: null,
  baseTokenId: null,
  quoteTokenId: null,
});

describe("priceImpactPct", () => {
  it("is amount / (2 x liquidity) in percent", () => {
    expect(priceImpactPct(1000, 100_000)).toBeCloseTo(0.5, 8);
  });
  it("never goes above 100%", () => {
    expect(priceImpactPct(2_800_000, 700_000)).toBe(100);
    expect(priceImpactPct(1, 0)).toBe(100);
  });
});

describe("deepestPool", () => {
  it("picks the most liquid pool and ignores pools with no figure", () => {
    expect(deepestPool([pool(10, "a"), pool(null, "b"), pool(500, "c"), pool(0, "d")])?.name).toBe("c");
    expect(deepestPool([pool(null)])).toBeNull();
    expect(deepestPool([])).toBeNull();
  });

  it("reads the recorded BONK pools", () => {
    const pools = toPoolDepths(tokenPoolsDto.parse(fixture("onchain-token-pools-bonk")));
    const best = deepestPool(pools);
    expect(best?.liquidityUsd).toBe(Math.max(...pools.flatMap((p) => (p.liquidityUsd === null ? [] : [p.liquidityUsd]))));
  });
});

describe("sellEverythingCost", () => {
  it("sums each coin's impact into its deepest pool; stablecoins cost nothing", () => {
    const result = sellEverythingCost(
      [
        { valueUsd: 10_000, stable: false, pools: [pool(1_000_000), pool(200_000)] }, // 0.5% = 50
        { valueUsd: 4_000, stable: false, pools: [pool(400_000)] }, // 0.5% = 20
        { valueUsd: 6_000, stable: true, pools: null },
      ],
      20_000,
    );
    expect(result?.costUsd).toBeCloseTo(70, 8);
    expect(result?.costPct).toBeCloseTo((70 / 20_000) * 100, 8);
    expect(result?.coins).toEqual({ counted: 3, of: 3 });
    expect(result?.coveredSharePct).toBe(100);
  });

  it("covers only the coins with pool data and says how much of the value that is", () => {
    const result = sellEverythingCost(
      [
        { valueUsd: 1_000, stable: false, pools: [pool(1_000_000)] },
        { valueUsd: 1_000, stable: false, pools: null },
      ],
      4_000,
    );
    expect(result?.coins).toEqual({ counted: 1, of: 2 });
    expect(result?.coveredSharePct).toBe(25);
  });

  it("is null when no volatile coin has pool data", () => {
    expect(sellEverythingCost([{ valueUsd: 100, stable: false, pools: null }, { valueUsd: 50, stable: true, pools: null }], 150)).toBeNull();
    expect(sellEverythingCost([], 0)).toBeNull();
  });

  it("is zero for a treasury of stablecoins only", () => {
    expect(sellEverythingCost([{ valueUsd: 50, stable: true, pools: null }], 50)?.costUsd).toBe(0);
  });
});
