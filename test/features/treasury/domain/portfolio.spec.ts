import { describe, expect, it } from "vitest";

import {
  holdingLabel,
  holdingShares,
  priceByToken,
  stableShare,
  topHoldings,
  weightedChange24hPct,
} from "@/features/treasury/domain/portfolio";

import { holding } from "./holding-builder";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

describe("weightedChange24hPct", () => {
  it("weights each coin's change by what it was worth a day ago", () => {
    // 100 up 10% (was 90.909), 100 down 10% (was 111.111): now 200, before 202.02.
    const result = weightedChange24hPct([
      holding({ valueUsd: 100, priceChange24hPct: 10 }),
      holding({ valueUsd: 100, priceChange24hPct: -10 }),
    ]);
    expect(result).toBeCloseTo(((200 - 202.0202) / 202.0202) * 100, 4);
  });

  it("is that coin's own change for a single coin", () => {
    expect(weightedChange24hPct([holding({ valueUsd: 50, priceChange24hPct: 4.1 })])).toBeCloseTo(4.1, 8);
  });

  it("leaves out coins with no change or no value, and is null when none is left", () => {
    expect(weightedChange24hPct([holding({ valueUsd: 100, priceChange24hPct: null }), holding({ valueUsd: null, priceChange24hPct: 5 })])).toBeNull();
    expect(weightedChange24hPct([])).toBeNull();
    const withUnknown = weightedChange24hPct([
      holding({ valueUsd: 100, priceChange24hPct: 2 }),
      holding({ valueUsd: 900, priceChange24hPct: null }),
    ]);
    expect(withUnknown).toBeCloseTo(2, 8);
  });
});

describe("stableShare", () => {
  it("counts USDC by mint and gives its share of the total", () => {
    const result = stableShare(
      [holding({ tokenAddress: USDC, symbol: "USDC", valueUsd: 250 }), holding({ symbol: "SOL", valueUsd: 750 })],
      "mainnet",
      1000,
    );
    expect(result).toEqual({ valueUsd: 250, sharePct: 25, symbols: ["USDC"] });
  });

  it("does not trust a symbol: a token called USDC with another mint is not a stablecoin", () => {
    const result = stableShare([holding({ symbol: "USDC", valueUsd: 100 })], "mainnet", 100);
    expect(result.valueUsd).toBe(0);
  });

  it("is per network: devnet USDC counts on devnet only", () => {
    const h = [holding({ tokenAddress: DEVNET_USDC, symbol: "USDC", valueUsd: 10 })];
    expect(stableShare(h, "devnet", 20).sharePct).toBe(50);
    expect(stableShare(h, "mainnet", 20).sharePct).toBe(0);
  });

  it("is 0% for an empty treasury", () => {
    expect(stableShare([], "mainnet", 0)).toEqual({ valueUsd: 0, sharePct: 0, symbols: [] });
  });
});

describe("holdingShares and topHoldings", () => {
  const holdings = [
    holding({ symbol: "B", valueUsd: 30 }),
    holding({ symbol: "A", valueUsd: 70 }),
    holding({ symbol: "Z", valueUsd: 0 }),
    holding({ symbol: "N", valueUsd: null }),
  ];

  it("lists priced holdings largest first with their share", () => {
    const shares = holdingShares(holdings, 100);
    expect(shares.map((s) => [s.label, s.sharePct])).toEqual([
      ["A", 70],
      ["B", 30],
    ]);
  });

  it("topHoldings takes the n largest that pass the filter", () => {
    expect(topHoldings(holdings, 1).map((h) => h.symbol)).toEqual(["A"]);
    expect(topHoldings(holdings, 5, (h) => h.symbol !== "A").map((h) => h.symbol)).toEqual(["B"]);
  });
});

describe("holdingLabel and priceByToken", () => {
  it("falls back to a shortened address when there is no symbol", () => {
    expect(holdingLabel({ symbol: null, tokenAddress: "DXSuyXabcdefghijklmnopqrstuvwxyz1234567890" })).toBe("DXSu…7890");
    expect(holdingLabel({ symbol: " JTO ", tokenAddress: "x" })).toBe("JTO");
  });

  it("maps only tokens that have a price", () => {
    const a = holding({ tokenAddress: "a", valueUsd: 1, priceUsd: 2 });
    const b = holding({ tokenAddress: "b", valueUsd: null, priceUsd: null });
    expect([...priceByToken([a, b])]).toEqual([["a", 2]]);
  });
});
