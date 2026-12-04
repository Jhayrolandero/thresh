import { describe, expect, it } from "vitest";

import { dailyFlow, largestPaymentOut, moneyFlow } from "@/features/treasury/domain/money-flow";

import { transfer } from "./transfer-builder";


describe("moneyFlow", () => {
  const prices = new Map([
    ["mintA", 2],
    ["mintB", 0.5],
  ]);

  it("values in and out at the token's price and counts each", () => {
    const flow = moneyFlow(
      [
        transfer({ direction: "out", tokenAddress: "mintA", amount: 100 }),
        transfer({ direction: "out", tokenAddress: "mintB", amount: 100 }),
        transfer({ direction: "in", tokenAddress: "mintA", amount: 10 }),
      ],
      prices,
    );
    expect(flow).toEqual({ outUsd: 250, inUsd: 20, outCount: 2, inCount: 1, unpricedCount: 0 });
  });

  it("counts transfers of unpriced tokens instead of treating them as $0", () => {
    const flow = moneyFlow([transfer({ tokenAddress: "mintZ", amount: 999 }), transfer({ tokenAddress: "mintA", amount: 1 })], prices);
    expect(flow).toMatchObject({ outUsd: 2, outCount: 1, unpricedCount: 1 });
  });

  it("is all zeros for no transfers", () => {
    expect(moneyFlow([], prices)).toEqual({ outUsd: 0, inUsd: 0, outCount: 0, inCount: 0, unpricedCount: 0 });
  });
});

describe("dailyFlow", () => {
  const prices = new Map([["mintA", 2]]);
  const NOW = Date.parse("2026-12-04T12:00:00Z");
  const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

  it("puts each priced transfer in its rolling 24-hour bucket, oldest day first", () => {
    const days = dailyFlow(
      [
        transfer({ direction: "out", amount: 10, blockTimestamp: hoursAgo(1) }), // today: 20
        transfer({ direction: "in", amount: 5, blockTimestamp: hoursAgo(30) }), // yesterday: 10
        transfer({ direction: "out", amount: 1, blockTimestamp: hoursAgo(24 * 29 + 2) }), // the oldest day: 2
        transfer({ direction: "out", amount: 99, blockTimestamp: hoursAgo(24 * 31) }), // outside the window
        transfer({ direction: "out", tokenAddress: "mintZ", amount: 99, blockTimestamp: hoursAgo(1) }), // unpriced
      ],
      prices,
      NOW,
      30,
    );
    expect(days).toHaveLength(30);
    expect(days[29]).toEqual({ outUsd: 20, inUsd: 0 });
    expect(days[28]).toEqual({ outUsd: 0, inUsd: 10 });
    expect(days[0]).toEqual({ outUsd: 2, inUsd: 0 });
    expect(days.slice(1, 28).every((d) => d.outUsd === 0 && d.inUsd === 0)).toBe(true);
  });
});

describe("largestPaymentOut", () => {
  const prices = new Map([["mintA", 2], ["mintB", 0.5]]);

  it("is the payment out worth the most dollars, not the biggest amount", () => {
    const largest = largestPaymentOut(
      [
        transfer({ direction: "out", tokenAddress: "mintA", amount: 10, symbol: "A", toAddress: "x" }),
        transfer({ direction: "out", tokenAddress: "mintB", amount: 100, symbol: "B", toAddress: "y", blockTimestamp: "2026-12-02T00:00:00Z" }),
        transfer({ direction: "in", tokenAddress: "mintA", amount: 1000, symbol: "A" }),
      ],
      prices,
    );
    expect(largest).toEqual({ amount: 100, symbol: "B", toAddress: "y", at: "2026-12-02T00:00:00Z", usd: 50 });
  });

  it("is null when nothing priced went out", () => {
    expect(largestPaymentOut([transfer({ direction: "in" })], prices)).toBeNull();
    expect(largestPaymentOut([transfer({ direction: "out", tokenAddress: "mintZ" })], prices)).toBeNull();
  });
});
