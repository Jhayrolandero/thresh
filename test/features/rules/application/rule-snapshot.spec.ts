import { describe, expect, it, vi } from "vitest";

import { ruleSnapshotFrom, snapshotHoldings, snapshotPayments } from "@/features/rules/application/rule-snapshot";
import type { HoldingsSnapshot } from "@/features/treasury/application/holdings-source";
import type { TreasurySources } from "@/features/treasury/application/treasury-sources";
import { DEVNET_UNAVAILABLE } from "@/features/treasury/application/dashboard-tiles";
import { NATIVE_SOL_ADDRESS, STABLECOIN_MINTS, WRAPPED_SOL_MINT } from "@/features/treasury/domain/coin-mints";
import type { Holding } from "@/features/treasury/domain/holding";
import type { Transfer } from "@/features/treasury/domain/transfer";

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
    holding({ tokenAddress: "sol", symbol: "SOL", valueUsd: 600, priceUsd: 57.3, priceChange24hPct: -4 }),
    holding({ tokenAddress: USDC, symbol: "USDC", valueUsd: 300, priceChange24hPct: 0 }),
    // Same ticker, another mint: one coin; the larger one's change speaks for both.
    holding({ tokenAddress: "fake-usdc", symbol: "usdc", valueUsd: 100, priceUsd: 0.5, priceChange24hPct: 9 }),
    // Unpriced: left out, never counted as 0.
    holding({ tokenAddress: "dust", symbol: "DUST", valueUsd: null }),
  ],
};

describe("snapshotHoldings", () => {
  it("one entry per ticker, largest first, with shares and the stablecoin share", () => {
    const s = snapshotHoldings(HOLDINGS, "mainnet");
    expect(s.coins).toEqual([
      { symbol: "SOL", valueUsd: 600, priceUsd: 57.3, sharePct: 60, stable: false, change24hPct: -4 },
      // Not every USDC mint is a known stablecoin, so the merged coin is not flagged as one…
      { symbol: "USDC", valueUsd: 400, priceUsd: null, tickerShared: true, sharePct: 40, stable: false, change24hPct: 0 },
    ]);
    // …but the real USDC still counts toward stablecoins (from the mints, before grouping).
    expect(s.stableValueUsd).toBe(300);
    expect(s.stableSharePct).toBe(30);
    expect(s.totalValueUsd).toBe(1000);
  });

  it("carries each coin's unit price from the same read as its value; a ticker two tokens share has none (never one picked by size)", () => {
    const prices = snapshotHoldings(HOLDINGS, "mainnet").coins.map((c) => [c.symbol, c.priceUsd, c.tickerShared]);
    expect(prices).toEqual([["SOL", 57.3, undefined], ["USDC", null, true]]);
    // Whichever position is larger, the price stays unknown.
    const flipped = { ...HOLDINGS, holdings: HOLDINGS.holdings.map((h) => (h.tokenAddress === "fake-usdc" ? { ...h, valueUsd: 900 } : h)) };
    expect(snapshotHoldings(flipped, "mainnet").coins.find((c) => c.symbol === "USDC")).toMatchObject({ priceUsd: null, tickerShared: true });
  });

  it("a ticker is shared by every mint with a balance, priced or not: a lookalike that gains or loses a price never moves the one watched", () => {
    const sol = holding({ tokenAddress: "sol", symbol: "SOL", valueUsd: 600, priceUsd: 57.3 });
    const lookalike = (over: Partial<Holding>) => holding({ tokenAddress: "fake-sol", symbol: "SOL", balance: 1_000, ...over });
    const coinOf = (holdings: Holding[]) => snapshotHoldings({ totalValueUsd: 600, holdingCount: holdings.length, truncated: false, holdings }, "mainnet").coins.find((c) => c.symbol === "SOL");
    expect(coinOf([sol])).toMatchObject({ priceUsd: 57.3 });
    expect(coinOf([sol])?.tickerShared).toBeUndefined();
    // The lookalike has no price today (filtered from the coins), and still makes the ticker shared.
    expect(coinOf([sol, lookalike({ valueUsd: null, priceUsd: null })])).toMatchObject({ priceUsd: null, tickerShared: true, valueUsd: 600 });
    // With a price tomorrow, still shared (not swapped to the lookalike's price, whichever is larger).
    expect(coinOf([sol, lookalike({ valueUsd: 9_000, priceUsd: 9 })])).toMatchObject({ priceUsd: null, tickerShared: true });
    // A mint with no balance left is not a token held.
    expect(coinOf([sol, lookalike({ balance: 0, valueUsd: null })])).toMatchObject({ priceUsd: 57.3 });
  });

  it("native SOL and wrapped SOL are one asset: a vault holding both reads one price and is no clash; a third mint called SOL still is", () => {
    const native = holding({ tokenAddress: NATIVE_SOL_ADDRESS, symbol: "SOL", valueUsd: 400, priceUsd: 57.3, balance: 7 });
    const wrapped = holding({ tokenAddress: WRAPPED_SOL_MINT, symbol: "SOL", valueUsd: 200, priceUsd: 57.3, balance: 3.5 });
    const third = holding({ tokenAddress: "fake-sol", symbol: "SOL", valueUsd: null, priceUsd: null, balance: 1_000 });
    const sol = (holdings: Holding[]) => snapshotHoldings({ totalValueUsd: 600, holdingCount: holdings.length, truncated: false, holdings }, "mainnet").coins.find((c) => c.symbol === "SOL");
    expect(sol([native, wrapped])).toMatchObject({ valueUsd: 600, priceUsd: 57.3 });
    expect(sol([native, wrapped])?.tickerShared).toBeUndefined();
    // Wrapped SOL priced and native unpriced (or the reverse) still one asset.
    expect(sol([native, { ...wrapped, valueUsd: null, priceUsd: null }])).toMatchObject({ priceUsd: 57.3 });
    expect(sol([native, wrapped, third])).toMatchObject({ priceUsd: null, tickerShared: true });
    expect(sol([wrapped, third])).toMatchObject({ priceUsd: null, tickerShared: true });
  });

  it("a devnet coin has no price a level can read (its balance is only valued at the mainnet price)", () => {
    expect(snapshotHoldings(HOLDINGS, "devnet").coins.map((c) => c.priceUsd)).toEqual([null, null]);
  });

  it("a known stablecoin mint counts toward the stablecoin share", () => {
    const s = snapshotHoldings({ ...HOLDINGS, holdings: HOLDINGS.holdings.slice(0, 2) }, "mainnet");
    expect(s.stableValueUsd).toBe(300);
    expect(s.stableSharePct).toBe(30);
  });
});

const NOW = Date.parse("2026-12-04T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const transfer = (hoursAgo: number, over: Partial<Transfer> = {}): Transfer => ({
  id: `t${hoursAgo}`,
  txHash: `tx${hoursAgo}`,
  blockNumber: 1000 - hoursAgo,
  blockTimestamp: new Date(NOW - hoursAgo * HOUR).toISOString(),
  direction: "out",
  tokenAddress: USDC,
  name: "USD Coin",
  symbol: "USDC",
  decimals: 6,
  amountRaw: "1",
  amount: 5000,
  fromAddress: "addr",
  toAddress: `to${hoursAgo}`,
  ...over,
});
const PRICES = new Map([[USDC, 1]]);

describe("snapshotPayments", () => {
  it("keeps the last 24 hours, newest first, priced, with first payments flagged", () => {
    const window = { transfers: [transfer(30, { toAddress: "bob" }), transfer(2, { toAddress: "bob" }), transfer(1)], pagesFetched: 1, truncated: false };
    const s = snapshotPayments(window, PRICES, NOW);
    expect(s.complete).toBe(true);
    expect(s.items.map((p) => [p.toAddress, p.amountUsd, p.toNewAddress])).toEqual([
      ["to1", 5000, true],
      ["bob", 5000, false],
    ]);
  });

  it("capped transfers that reach back past the day: the day is complete, new-address unknown", () => {
    const s = snapshotPayments({ transfers: [transfer(30), transfer(1)], pagesFetched: 10, truncated: true }, PRICES, NOW);
    expect(s.complete).toBe(true);
    expect(s.items[0].toNewAddress).toBeNull();
  });

  it("capped transfers that stop inside the day: incomplete", () => {
    const s = snapshotPayments({ transfers: [transfer(5), transfer(1)], pagesFetched: 10, truncated: true }, PRICES, NOW);
    expect(s.complete).toBe(false);
    expect(s.items).toHaveLength(2);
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
    expect(without.payments).toEqual({ status: "ok", data: { items: [], complete: true } });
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
