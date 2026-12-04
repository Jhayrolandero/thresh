import { describe, expect, it } from "vitest";

import { latestPaymentsOut } from "@/features/treasury/domain/payments";

import { toTransfers, walletTransfersDto } from "@/features/treasury/data/coingecko/dto/wallet";
import { fixture } from "../data/coingecko/fake-fetch";
import { transfer } from "./transfer-builder";

const prices = new Map([["mintA", 2]]);
const out = (id: string, to: string, at: string, over = {}) =>
  transfer({ id, txHash: id, toAddress: to, blockTimestamp: at, direction: "out", ...over });

describe("latestPaymentsOut", () => {
  const transfers = [
    out("c", "bob", "2026-12-03T00:00:00Z"),
    out("a", "alice", "2026-12-01T00:00:00Z"),
    out("b", "bob", "2026-12-02T00:00:00Z"),
    transfer({ id: "in", direction: "in", blockTimestamp: "2026-12-04T00:00:00Z" }),
  ];

  it("lists payments out newest first, whatever order they arrive in, and ignores payments in", () => {
    expect(latestPaymentsOut(transfers, prices, { complete: true }, 10).map((p) => p.txHash)).toEqual(["c", "b", "a"]);
  });

  it("flags the first payment to each address in the window", () => {
    const flags = Object.fromEntries(latestPaymentsOut(transfers, prices, { complete: true }, 10).map((p) => [p.txHash, p.firstToAddress]));
    expect(flags).toEqual({ a: true, b: true, c: false });
  });

  it("makes no claim when the window was cut short", () => {
    expect(latestPaymentsOut(transfers, prices, { complete: false }, 10).every((p) => p.firstToAddress === null)).toBe(true);
  });

  it("applies the limit after sorting and prices what it can", () => {
    const [latest] = latestPaymentsOut([out("x", "z", "2026-12-05T00:00:00Z", { amount: 5 }), ...transfers], prices, { complete: true }, 1);
    expect(latest).toMatchObject({ txHash: "x", valueUsd: 10, symbol: "A" });
    expect(latestPaymentsOut([out("y", "z", "2026-12-05T00:00:00Z", { tokenAddress: "none" })], prices, { complete: true }, 1)[0].valueUsd).toBeNull();
  });

  it("works on the recorded Pyth 30-day transfers: newest first, a first payment is a first", () => {
    const recorded = toTransfers(walletTransfersDto.parse(fixture("wallet-transfers-30d-pyth_unix")));
    const payments = latestPaymentsOut(recorded, new Map(), { complete: true }, 1000);
    const times = payments.map((p) => Date.parse(p.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    // The oldest payment to any address is a first payment.
    expect(payments.at(-1)?.firstToAddress).toBe(true);
  });
});
