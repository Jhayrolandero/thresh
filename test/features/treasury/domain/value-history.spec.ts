import { describe, expect, it } from "vitest";

import type { PricePoint } from "@/features/treasury/domain/price";
import { SERIES_POINTS, valueSeries } from "@/features/treasury/domain/value-history";

import { fixture } from "../data/coingecko/fake-fetch";

const DAY = 24 * 60 * 60 * 1000;
const END = 100 * DAY;

/** One price per day from `days` days before END to END. */
const dailyPrices = (days: number, price: (day: number) => number): PricePoint[] =>
  Array.from({ length: days + 1 }, (_, i) => ({ timestamp: END - (days - i) * DAY, priceUsd: price(i) }));

describe("valueSeries", () => {
  it("sums amount x price over a shared grid", () => {
    const series = valueSeries(
      [
        { amount: 2, valueUsd: 20, prices: dailyPrices(30, () => 10) },
        { amount: 1, valueUsd: 5, prices: dailyPrices(30, (d) => 5 + d) },
      ],
      { endMs: END, days: 30, totalValueUsd: 25 },
    );
    expect(series?.points).toHaveLength(SERIES_POINTS);
    expect(series?.points[0].v).toBeCloseTo(2 * 10 + 5, 6);
    expect(series?.points.at(-1)?.v).toBeCloseTo(2 * 10 + 35, 6);
    expect(series?.changePct).toBeCloseTo(((55 - 25) / 25) * 100, 6);
    expect(series?.coverage).toEqual({ coins: 2, of: 2, sharePct: 100 });
  });

  it("carries a coin's last price forward between its points", () => {
    const series = valueSeries([{ amount: 1, valueUsd: 8, prices: [{ timestamp: END - 10 * DAY, priceUsd: 4 }, { timestamp: END, priceUsd: 8 }] }], {
      endMs: END,
      days: 10,
      totalValueUsd: 8,
    });
    // Halfway there is no point yet: still the first price.
    expect(series?.points[Math.floor(SERIES_POINTS / 2)].v).toBe(4);
    expect(series?.points.at(-1)?.v).toBe(8);
  });

  it("leaves out a coin whose history starts after the range and says so in the coverage", () => {
    const series = valueSeries(
      [
        { amount: 1, valueUsd: 60, prices: dailyPrices(30, () => 60) },
        { amount: 1, valueUsd: 40, prices: dailyPrices(5, () => 40) },
      ],
      { endMs: END, days: 30, totalValueUsd: 100 },
    );
    expect(series?.coverage).toEqual({ coins: 1, of: 2, sharePct: 60 });
    expect(series?.points.every((p) => p.v === 60)).toBe(true);
  });

  it("is null when no coin has history for the range", () => {
    expect(valueSeries([{ amount: 1, valueUsd: 1, prices: dailyPrices(5, () => 1) }], { endMs: END, days: 30, totalValueUsd: 1 })).toBeNull();
    expect(valueSeries([{ amount: 1, valueUsd: 1, prices: [] }], { endMs: END, days: 7, totalValueUsd: 1 })).toBeNull();
  });

  it("works on the recorded 30-day SOL chart (hourly points)", () => {
    const prices = (fixture("market-chart-sol-30d") as { prices: [number, number][] }).prices.map(([timestamp, priceUsd]) => ({ timestamp, priceUsd }));
    const end = prices.at(-1)!.timestamp;
    const thirty = valueSeries([{ amount: 10, valueUsd: 10 * prices.at(-1)!.priceUsd, prices }], { endMs: end, days: 30, totalValueUsd: 10 * prices.at(-1)!.priceUsd });
    const seven = valueSeries([{ amount: 10, valueUsd: 10 * prices.at(-1)!.priceUsd, prices }], { endMs: end, days: 7, totalValueUsd: 10 * prices.at(-1)!.priceUsd });
    expect(thirty?.points[0].v).toBeCloseTo(10 * prices[0].priceUsd, 6);
    expect(seven?.points[0].v).not.toBeCloseTo(thirty!.points[0].v, 2);
    // 90 days is out of reach for a 30-day history.
    expect(valueSeries([{ amount: 10, valueUsd: 1, prices }], { endMs: end, days: 90, totalValueUsd: 1 })).toBeNull();
  });
});
