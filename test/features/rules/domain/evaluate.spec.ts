import { describe, expect, it } from "vitest";

import { allOf, metric, payments, type Check } from "@/features/rules/domain/check";
import { evaluateCheck } from "@/features/rules/domain/evaluate";
import { ANY_COIN } from "@/features/rules/domain/signals";

import { coin, payment, snapshot } from "./snapshot-builder";

const COIN_CAP = allOf(metric({ signal: "coin_share", coin: ANY_COIN, op: "<=", threshold: 40 }));
const STABLE_FLOOR = allOf(metric({ signal: "stable_share", op: ">=", threshold: 30 }));
const DROP = allOf(metric({ signal: "coin_change", coin: ANY_COIN, window: "24h", op: ">", threshold: -15 }));
const NEW_PAYEE = allOf(payments({ field: "amount_usd", op: ">", value: 2500 }, { field: "to_new_address", op: "=", value: true }));

const mix = (sol: number) =>
  snapshot({ coins: [coin({ symbol: "SOL", sharePct: sol, change24hPct: -2.3 }), coin({ symbol: "USDC", sharePct: 100 - sol, stable: true, change24hPct: 0 })] });

describe("coin_share", () => {
  it("any coin: the largest decides; broken past the cap, with what and how much", () => {
    expect(evaluateCheck(COIN_CAP, mix(55))).toEqual({
      status: "broken",
      now: "SOL 55%",
      detail: "SOL's share of the treasury is 55%, past the 40% limit.",
      ratio: 1,
    });
  });

  it("close from 80% of the way to the cap; ok below", () => {
    const close = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 33 }), coin({ symbol: "JTO", sharePct: 33 }), coin({ symbol: "BONK", sharePct: 34 })] });
    expect(evaluateCheck(COIN_CAP, close)).toMatchObject({ status: "close", now: "BONK 34%", ratio: 0.85 });
    const ok = snapshot({ coins: [coin({ symbol: "A", sharePct: 25 }), coin({ symbol: "B", sharePct: 25 }), coin({ symbol: "C", sharePct: 25 }), coin({ symbol: "D", sharePct: 25 })] });
    expect(evaluateCheck(COIN_CAP, ok)).toMatchObject({ status: "ok", now: "A 25%" });
  });

  it("exactly at the cap holds ('at or below'), and counts as close", () => {
    const at = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 40 }), coin({ symbol: "JTO", sharePct: 30 }), coin({ symbol: "USDC", sharePct: 30, stable: true })] });
    expect(evaluateCheck(COIN_CAP, at).status).toBe("close");
  });

  it("a named coin reads that coin; one not held is unknown, not ok", () => {
    const solCap = allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 60 }));
    expect(evaluateCheck(solCap, mix(55))).toMatchObject({ status: "close", now: "SOL 55%" });
    const bonkCap = allOf(metric({ signal: "coin_share", coin: "BONK", op: "<", threshold: 60 }));
    expect(evaluateCheck(bonkCap, mix(55))).toMatchObject({ status: "unknown", detail: "BONK is not held by this treasury." });
  });

  it("no priced holdings: unknown with a reason", () => {
    expect(evaluateCheck(COIN_CAP, snapshot({}))).toEqual({ status: "unknown", now: "unknown", detail: "No priced holdings to check.", ratio: null });
  });

  it("holdings that could not be read: unknown with the source's reason", () => {
    const s = { ...snapshot({}), holdings: { status: "unknown" as const, reason: "We could not reach CoinGecko." } };
    expect(evaluateCheck(COIN_CAP, s)).toMatchObject({ status: "unknown", detail: "We could not reach CoinGecko." });
  });
});

describe("stable_share and dollar signals", () => {
  it("a floor breaks under it and is close up to 1.25x it", () => {
    expect(evaluateCheck(STABLE_FLOOR, mix(80))).toMatchObject({ status: "broken", now: "20%" });
    expect(evaluateCheck(STABLE_FLOOR, mix(65))).toMatchObject({ status: "close", now: "35%" });
    expect(evaluateCheck(STABLE_FLOOR, mix(50))).toMatchObject({ status: "ok", now: "50%" });
  });

  it("total and stablecoin dollars", () => {
    const floor = allOf(metric({ signal: "total_value_usd", op: ">=", threshold: 20_000 }));
    expect(evaluateCheck(floor, mix(50))).toMatchObject({ status: "broken", now: "$10,000" });
    const stables = allOf(metric({ signal: "stable_value_usd", op: ">", threshold: 1000 }));
    expect(evaluateCheck(stables, mix(50))).toMatchObject({ status: "ok", now: "$5,000" });
  });
});

describe("price changes", () => {
  it("any coin: the worst drop decides; signed readings", () => {
    const s = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 50, change24hPct: -16 }), coin({ symbol: "JTO", sharePct: 50, change24hPct: 4 })] });
    expect(evaluateCheck(DROP, s)).toMatchObject({ status: "broken", now: "SOL −16%" });
    expect(evaluateCheck(DROP, mix(50))).toMatchObject({ status: "ok", now: "SOL −2.3%" });
    const near = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100, change24hPct: -13 })] });
    expect(evaluateCheck(DROP, near)).toMatchObject({ status: "close", ratio: 13 / 15 });
  });

  it("any coin with some changes missing: a known drop still breaks it, but it is never ok", () => {
    const partial = (sol: number) =>
      snapshot({ coins: [coin({ symbol: "SOL", sharePct: 60, change24hPct: sol }), coin({ symbol: "DUST", sharePct: 40, change24hPct: null })] });
    expect(evaluateCheck(DROP, partial(-2))).toEqual({
      status: "unknown",
      now: "unknown",
      detail: "No 24h price change for DUST, so not every coin could be checked.",
      ratio: null,
    });
    expect(evaluateCheck(DROP, partial(-20))).toMatchObject({ status: "broken", now: "SOL −20%" });
  });

  it("no 24h change for any coin: unknown", () => {
    const s = snapshot({ coins: [coin({ symbol: "XYZ", sharePct: 100, change24hPct: null })] });
    expect(evaluateCheck(DROP, s)).toMatchObject({ status: "unknown", detail: "No 24h price change for these coins." });
  });

  it("7-day signals read the price history; without it they are unknown", () => {
    const weekly = allOf(metric({ signal: "total_change", window: "7d", op: ">", threshold: -10 }));
    expect(evaluateCheck(weekly, mix(50)).status).toBe("unknown");
    const s = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100 })], history: { change7dPct: -12, coinChange7dPct: { SOL: -12 } } });
    expect(evaluateCheck(weekly, s)).toMatchObject({ status: "broken", now: "−12%" });
    const solWeek = allOf(metric({ signal: "coin_change", coin: "SOL", window: "7d", op: ">=", threshold: -20 }));
    expect(evaluateCheck(solWeek, s)).toMatchObject({ status: "ok", now: "SOL −12%" });
  });

  it("the treasury's 24h change", () => {
    const daily = allOf(metric({ signal: "total_change", window: "24h", op: ">", threshold: -5 }));
    expect(evaluateCheck(daily, snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100 })], change24hPct: -6 }))).toMatchObject({ status: "broken", now: "−6%" });
  });
});

describe("payments", () => {
  it("a matching payment breaks the rule; the count is the reading", () => {
    const s = snapshot({ coins: [coin({ symbol: "USDC", sharePct: 100, stable: true })], payments: [payment({ amountUsd: 3000, toNewAddress: true })] });
    expect(evaluateCheck(NEW_PAYEE, s)).toMatchObject({ status: "broken", now: "1 in 24h", detail: "1 payment out in the last 24h matched (largest $3,000)." });
  });

  it("a payment to a known address, or under the limit, does not; close from 80% of the amount", () => {
    const known = snapshot({ payments: [payment({ amountUsd: 9000, toNewAddress: false })] });
    expect(evaluateCheck(NEW_PAYEE, known)).toMatchObject({ status: "ok", now: "0 of 1 in 24h" });
    const near = snapshot({ payments: [payment({ amountUsd: 2100, toNewAddress: true })] });
    expect(evaluateCheck(NEW_PAYEE, near)).toMatchObject({ status: "close", ratio: 2100 / 2500 });
  });

  it("no payments: ok", () => {
    expect(evaluateCheck(NEW_PAYEE, snapshot({ payments: [] }))).toMatchObject({ status: "ok", now: "none in 24h", ratio: 0 });
  });

  it("devnet (no transfer data): unknown with the reason, not ok", () => {
    const s = snapshot({ payments: "Not available on devnet: CoinGecko has no onchain data for it." });
    expect(evaluateCheck(NEW_PAYEE, s)).toEqual({ status: "unknown", now: "unknown", detail: "Not available on devnet: CoinGecko has no onchain data for it.", ratio: null });
  });

  it("a cut-short history (new address unknown) or an unpriced payment: unknown, not ok", () => {
    const truncated = snapshot({ payments: [payment({ amountUsd: 5000, toNewAddress: null })] });
    expect(evaluateCheck(NEW_PAYEE, truncated).status).toBe("unknown");
    const unpriced = snapshot({ payments: [payment({ amountUsd: null, toNewAddress: true })] });
    expect(evaluateCheck(NEW_PAYEE, unpriced).status).toBe("unknown");
    // A definite match still breaks it, whatever else is unknown.
    const both = snapshot({ payments: [payment({ amountUsd: null, toNewAddress: true }), payment({ amountUsd: 9000, toNewAddress: true })] });
    expect(evaluateCheck(NEW_PAYEE, both).status).toBe("broken");
  });

  it("transfers that don't reach back 24h: unknown, unless a payment read already breaks it", () => {
    const partial = snapshot({ payments: [payment({ amountUsd: 100, toNewAddress: true })], paymentsComplete: false });
    expect(evaluateCheck(NEW_PAYEE, partial)).toMatchObject({ status: "unknown", detail: expect.stringContaining("don't reach back 24h") });
    const breached = snapshot({ payments: [payment({ amountUsd: 9000, toNewAddress: true })], paymentsComplete: false });
    expect(evaluateCheck(NEW_PAYEE, breached).status).toBe("broken");
  });

  it("token conditions match the ticker", () => {
    const usdcOnly: Check = allOf(payments({ field: "token", op: "=", value: "SOL" }));
    expect(evaluateCheck(usdcOnly, snapshot({ payments: [payment({ token: "USDC" })] })).status).toBe("ok");
    expect(evaluateCheck(usdcOnly, snapshot({ payments: [payment({ token: "SOL" })] })).status).toBe("broken");
  });
});

describe("combining terms", () => {
  const s = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 55, change24hPct: -2 }), coin({ symbol: "USDC", sharePct: 45, stable: true, change24hPct: 0 })] });

  it("all: one failing term breaks it; an unknown term with none failing is unknown", () => {
    expect(evaluateCheck({ ...COIN_CAP, terms: [...STABLE_FLOOR.terms, ...COIN_CAP.terms] }, s)).toMatchObject({ status: "broken", now: "SOL 55%" });
    const withUnknown: Check = { ...STABLE_FLOOR, terms: [...STABLE_FLOOR.terms, metric({ signal: "total_change", window: "7d", op: ">", threshold: -10 })] };
    expect(evaluateCheck(withUnknown, s).status).toBe("unknown");
  });

  it("any: one holding term is enough", () => {
    const either: Check = { version: 1, mode: "any", terms: [...COIN_CAP.terms, ...STABLE_FLOOR.terms] };
    expect(evaluateCheck(either, s)).toMatchObject({ status: "ok", now: "45%" });
    const neither: Check = { version: 1, mode: "any", terms: [...COIN_CAP.terms, metric({ signal: "stable_share", op: ">=", threshold: 50 })] };
    expect(evaluateCheck(neither, s).status).toBe("broken");
  });

  it("an explicit closeAt replaces the 80% default", () => {
    const early = allOf(metric({ signal: "coin_share", coin: ANY_COIN, op: "<=", threshold: 60, closeAt: 50 }));
    expect(evaluateCheck(early, s).status).toBe("close");
    const late = allOf(metric({ signal: "coin_share", coin: ANY_COIN, op: "<=", threshold: 60, closeAt: 58 }));
    expect(evaluateCheck(late, s).status).toBe("ok");
  });
});
