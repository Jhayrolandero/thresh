import { describe, expect, it, vi } from "vitest";

import { ruleSnapshotFrom, snapshotHoldings } from "@/features/rules/application/rule-snapshot";
import type { HoldingsSnapshot } from "@/features/treasury/application/holdings-source";
import type { TreasurySources } from "@/features/treasury/application/treasury-sources";
import { DEVNET_UNAVAILABLE } from "@/features/treasury/application/dashboard-tiles";
import { STABLECOIN_MINTS } from "@/features/treasury/domain/coin-mints";
import type { Holding } from "@/features/treasury/domain/holding";

const USDC = [...STABLECOIN_MINTS.mainnet][0];

const holding = (over: Partial<Holding>): Holding => ({
  network: "solana",
  tokenAddress: "mint",
  tokenType: "spl",
  name: null,
  symbol: null,
  decimals: 6,
  coingeckoCoinId: null,
  balanceRaw: "1",
  balance: 1,
  priceUsd: 1,
  valueUsd: 0,
  priceChange24hPct: null,
  totalReserveUsd: null,
  ...over,
});

const HOLDINGS: HoldingsSnapshot = {
  totalValueUsd: 1000,
  holdingCount: 4,
  truncated: false,
  holdings: [
    holding({ tokenAddress: "sol", symbol: "SOL", valueUsd: 600, priceChange24hPct: -4 }),
    holding({ tokenAddress: USDC, symbol: "USDC", valueUsd: 300, priceChange24hPct: 0 }),
    // Same ticker, another mint: one coin; the larger one's change speaks for both.
    holding({ tokenAddress: "fake-usdc", symbol: "usdc", valueUsd: 100, priceChange24hPct: 9 }),
    // Unpriced: left out, never counted as 0.
    holding({ tokenAddress: "dust", symbol: "DUST", valueUsd: null }),
  ],
};

describe("snapshotHoldings", () => {
  it("one entry per ticker, largest first, with shares and the stablecoin share", () => {
    const s = snapshotHoldings(HOLDINGS, "mainnet");
    expect(s.coins).toEqual([
      { symbol: "SOL", valueUsd: 600, sharePct: 60, stable: false, change24hPct: -4 },
      // Not every USDC mint is a known stablecoin, so the merged coin is not counted as one.
      { symbol: "USDC", valueUsd: 400, sharePct: 40, stable: false, change24hPct: 0 },
    ]);
    expect(s.stableValueUsd).toBe(0);
    expect(s.totalValueUsd).toBe(1000);
  });

  it("a known stablecoin mint counts toward the stablecoin share", () => {
    const s = snapshotHoldings({ ...HOLDINGS, holdings: HOLDINGS.holdings.slice(0, 2) }, "mainnet");
    expect(s.stableValueUsd).toBe(300);
    expect(s.stableSharePct).toBe(30);
  });
});

function sources(over: Partial<TreasurySources>): TreasurySources {
  return {
    address: "addr",
    network: "mainnet",
    fetchedAt: 1_000,
    holdings: Promise.resolve(HOLDINGS),
    transfers: Promise.resolve({ transfers: [], pagesFetched: 1, truncated: false }),
    transferPrices: Promise.resolve(new Map()),
    charts: vi.fn(() => Promise.resolve(new Map())),
    ...over,
  };
}

describe("ruleSnapshotFrom", () => {
  it("reads the price history only when a rule needs a 7-day signal", async () => {
    const s = sources({});
    const without = await ruleSnapshotFrom(s, { needsHistory: false });
    expect(s.charts).not.toHaveBeenCalled();
    expect(without.history.status).toBe("unknown");
    expect(without.payments).toEqual({ status: "ok", data: { items: [] } });
    const withHistory = await ruleSnapshotFrom(s, { needsHistory: true });
    expect(s.charts).toHaveBeenCalledOnce();
    expect(withHistory.history.status).toBe("ok");
  });

  it("devnet: payments are unknown with the reason", async () => {
    const s = await ruleSnapshotFrom(sources({ network: "devnet", transfers: null, transferPrices: null }), { needsHistory: false });
    expect(s.payments).toEqual({ status: "unknown", reason: DEVNET_UNAVAILABLE });
    expect(s.holdings.status).toBe("ok");
  });

  it("a failed source makes only its own section unknown", async () => {
    const failing = Promise.reject(new Error("boom"));
    failing.catch(() => {});
    const s = await ruleSnapshotFrom(sources({ holdings: failing }), { needsHistory: true });
    expect(s.holdings.status).toBe("unknown");
    expect(s.history.status).toBe("unknown");
    expect(s.payments.status).toBe("ok");
  });
});
