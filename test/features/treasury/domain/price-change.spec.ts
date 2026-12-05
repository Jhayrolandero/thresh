import { describe, expect, it } from "vitest";

import { priceChangePct, type PricePoint } from "@/features/treasury/domain/price";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000_000;
const at = (hoursAgo: number, priceUsd: number): PricePoint => ({ timestamp: NOW - hoursAgo * HOUR, priceUsd });

describe("priceChangePct", () => {
  const series = [at(0, 120), at(24, 110), at(24 * 7, 100), at(24 * 7 + 1, 90)];

  it("compares the last price with the last one at or before the start", () => {
    expect(priceChangePct(series, NOW - 7 * DAY)).toBeCloseTo(20);
    expect(priceChangePct(series, NOW - DAY)).toBeCloseTo(9.0909, 3);
  });

  it("does not care about the order of the points", () => {
    expect(priceChangePct([...series].reverse(), NOW - 7 * DAY)).toBeCloseTo(20);
  });

  it("is null when the history does not reach back that far", () => {
    expect(priceChangePct(series, NOW - 30 * DAY)).toBeNull();
    expect(priceChangePct([], NOW - DAY)).toBeNull();
  });

  it("counts a history that starts shortly after the start only within the tolerance", () => {
    const thirty = [at(0, 60), at(24 * 30 - 2, 50)];
    expect(priceChangePct(thirty, NOW - 30 * DAY)).toBeNull();
    expect(priceChangePct(thirty, NOW - 30 * DAY, DAY)).toBeCloseTo(20);
    expect(priceChangePct([at(0, 60), at(24 * 28, 50)], NOW - 30 * DAY, DAY)).toBeNull();
  });

  it("is null for a zero start price", () => {
    expect(priceChangePct([at(24, 0), at(0, 5)], NOW - DAY)).toBeNull();
  });
});
