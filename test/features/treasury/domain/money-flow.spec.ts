import { describe, expect, it } from "vitest";

import { moneyFlow } from "@/features/treasury/domain/money-flow";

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
