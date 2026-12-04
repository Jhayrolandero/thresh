import { describe, expect, it } from "vitest";

import { heldCoins } from "@/features/watch/application/held-coins";
import type { Holding } from "@/features/treasury/domain/holding";

const holding = (over: Partial<Holding>): Holding => ({
  network: "solana",
  tokenAddress: "mint",
  tokenType: "spl",
  name: null,
  symbol: "SOL",
  decimals: 9,
  coingeckoCoinId: "solana",
  balanceRaw: "1",
  balance: 1,
  priceUsd: 100,
  valueUsd: 100,
  priceChange24hPct: 12,
  totalReserveUsd: null,
  ...over,
});

describe("heldCoins", () => {
  it("gives each ticker once with its share, change and the CoinGecko id of its largest holding", () => {
    const coins = heldCoins(
      {
        holdings: [holding({ valueUsd: 60 }), holding({ tokenAddress: "wrapped", symbol: "SOL", valueUsd: 20, coingeckoCoinId: "wrapped-solana" }), holding({ tokenAddress: "u", symbol: "USDC", coingeckoCoinId: "usd-coin", valueUsd: 20, priceChange24hPct: 0 })],
        totalValueUsd: 100,
        holdingCount: 3,
        truncated: false,
      },
      "mainnet",
    );
    expect(coins).toEqual([
      { symbol: "SOL", coinId: "solana", sharePct: 80, valueUsd: 80, change24hPct: 12 },
      { symbol: "USDC", coinId: "usd-coin", sharePct: 20, valueUsd: 20, change24hPct: 0 },
    ]);
  });

  it("leaves the id empty for a coin CoinGecko doesn't list", () => {
    const [coin] = heldCoins({ holdings: [holding({ coingeckoCoinId: null })], totalValueUsd: 100, holdingCount: 1, truncated: false }, "mainnet");
    expect(coin.coinId).toBeNull();
  });
});
