import { describe, expect, it } from "vitest";

import { LIQUIDITY_COINS, liquidityCandidates, liquidityOf } from "@/features/agent/domain/liquidity-summary";
import { STABLECOIN_MINTS } from "@/features/treasury/domain/coin-mints";
import type { PoolDepth } from "@/features/treasury/domain/pool-depth";

import { holding } from "../../treasury/domain/holding-builder";

const USDC = [...STABLECOIN_MINTS.mainnet][0];
const pool = (liquidityUsd: number | null, name = "SOL / USDC"): PoolDepth => ({ poolAddress: name, name, dexId: "raydium", liquidityUsd, volume24hUsd: 1, baseTokenId: null, quoteTokenId: null });

describe("liquidityCandidates", () => {
  const held = [
    holding({ symbol: "USDC", tokenAddress: USDC, valueUsd: 9000 }),
    holding({ symbol: "SOL", name: "Solana", valueUsd: 5000 }),
    holding({ symbol: "JTO", valueUsd: 4000 }),
    holding({ symbol: "PYTH", valueUsd: 3000 }),
    holding({ symbol: "BONK", valueUsd: 2000 }),
  ];

  it("takes the largest non-stable coins, at most three", () => {
    const { holdings } = liquidityCandidates(held, "mainnet");
    expect(holdings.map((h) => h.symbol)).toEqual(["SOL", "JTO", "PYTH"]);
    expect(holdings).toHaveLength(LIQUIDITY_COINS);
  });

  it("takes one named coin by symbol or name, and explains a stablecoin or a coin not held", () => {
    expect(liquidityCandidates(held, "mainnet", "pyth").holdings.map((h) => h.symbol)).toEqual(["PYTH"]);
    expect(liquidityCandidates(held, "mainnet", "Solana").holdings.map((h) => h.symbol)).toEqual(["SOL"]);
    expect(liquidityCandidates(held, "mainnet", "usdc")).toMatchObject({ holdings: [], note: expect.stringContaining("stablecoin") });
    expect(liquidityCandidates(held, "mainnet", "doge")).toMatchObject({ holdings: [], note: expect.stringContaining("holds no priced coin") });
  });
});

describe("liquidityOf", () => {
  it("reports the deepest pool and the dashboard's own impact estimate for the whole position", () => {
    const sol = holding({ symbol: "SOL", balance: 50, valueUsd: 10_000 });
    const [row] = liquidityOf([sol], new Map([[sol.tokenAddress, [pool(200_000, "small"), pool(1_000_000, "big"), pool(null, "none")]]]));
    // 10,000 / (2 x 1,000,000) = 0.5%
    expect(row).toEqual({ symbol: "SOL", positionUsd: "$10,000", amount: "50", deepestPool: { name: "big", dex: "raydium", liquidityUsd: "$1,000,000" }, poolCount: 3, impactSellingAll: "0.5%" });
  });

  it("never rounds a tiny impact down to 0%", () => {
    const sol = holding({ symbol: "SOL", balance: 1, valueUsd: 2 });
    expect(liquidityOf([sol], new Map([[sol.tokenAddress, [pool(1_000_000)]]]))[0].impactSellingAll).toBe("under 0.1%");
  });

  it("gives no pool and no impact for a coin CoinGecko has no pools for", () => {
    const jto = holding({ symbol: "JTO", valueUsd: 100 });
    expect(liquidityOf([jto], new Map())[0]).toMatchObject({ deepestPool: null, poolCount: 0, impactSellingAll: null });
  });
});
