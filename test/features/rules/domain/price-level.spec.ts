import { describe, expect, it } from "vitest";

import { allOf, metric, parseCheck } from "@/features/rules/domain/check";
import { describeCheck, ONE_SHOT_NOTE } from "@/features/rules/domain/describe";
import { evaluateCheck } from "@/features/rules/domain/evaluate";
import { formatPrice } from "@/features/rules/domain/format";
import { alreadyPastReason, coinPricesOf, priceLevelRefusal, reachesOp, resolveReaches } from "@/features/rules/domain/price-level";
import { describeSignals } from "@/features/rules/domain/signals";

import { coin, snapshot } from "./snapshot-builder";

const sol = (priceUsd: number | null) => snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100, priceUsd })] });
const BELOW = allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }));
const ABOVE = allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: ">", threshold: 57 }));

describe("coin_price_usd reading", () => {
  it("holds below the level, close from 80% of the way to it, and reads the price with cents", () => {
    expect(evaluateCheck(BELOW, sol(50))).toMatchObject({ status: "close", now: "SOL $50", ratio: 50 / 57 });
    expect(evaluateCheck(BELOW, sol(40))).toMatchObject({ status: "ok", detail: "SOL's price is $40; the limit is $57." });
    expect(evaluateCheck(BELOW, sol(53.25)).detail).toBe("SOL's price is $53.25, close to $57.");
  });

  it("breaks at the level and above it, with the price as it is", () => {
    expect(evaluateCheck(BELOW, sol(57))).toMatchObject({ status: "broken", now: "SOL $57" });
    expect(evaluateCheck(BELOW, sol(57.3))).toEqual({ status: "broken", now: "SOL $57.30", detail: "SOL's price is $57.30, past the $57 limit.", ratio: 1 });
  });

  it("holds above the level and breaks at it or below (the other direction)", () => {
    expect(evaluateCheck(ABOVE, sol(80)).status).toBe("ok");
    expect(evaluateCheck(ABOVE, sol(60)).status).toBe("close");
    expect(evaluateCheck(ABOVE, sol(57)).status).toBe("broken");
    expect(evaluateCheck(ABOVE, sol(56.99))).toMatchObject({ status: "broken", now: "SOL $56.99" });
  });

  it("is unknown, with a reason, when the coin has no price, is not held, or the holdings were not read", () => {
    expect(evaluateCheck(BELOW, sol(null))).toMatchObject({ status: "unknown", now: "unknown", detail: "SOL has no USD price to check (devnet coins have none)." });
    expect(evaluateCheck(BELOW, snapshot({ coins: [coin({ symbol: "JUP", sharePct: 100, priceUsd: 1 })] }))).toMatchObject({ status: "unknown", detail: "SOL is not held by this treasury." });
    const down = { ...sol(50), holdings: { status: "unknown" as const, reason: "CoinGecko is down." } };
    expect(evaluateCheck(BELOW, down)).toMatchObject({ status: "unknown", detail: "CoinGecko is down." });
  });

  it("does not take 'any' coin: a stored or sent check with it is not a check", () => {
    const parsed = parseCheck({ version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", coin: "ANY", op: "<", threshold: 57 }] });
    expect(parsed.ok).toBe(false);
    expect(parseCheck({ version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", op: "<", threshold: 57 }] }).ok).toBe(false);
    expect(parseCheck({ version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", coin: "sol", op: "<", threshold: 57 }] }).ok).toBe(true);
  });

  it("is described in cents and says it fires once; other checks say nothing of it", () => {
    expect(describeCheck(BELOW)).toBe(`I'll check that SOL's price stays below $57. ${ONE_SHOT_NOTE}`);
    expect(describeCheck(allOf(metric({ signal: "coin_price_usd", coin: "BONK", op: ">", threshold: 0.0312 })))).toContain("BONK's price stays above $0.0312.");
    expect(describeCheck(allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 60 })))).not.toContain("fires once");
  });

  it("is offered to the model in the signal list, and left out of starter ideas", () => {
    expect(describeSignals()).toContain("coin_price_usd (coin):");
    expect(describeSignals({ levels: false })).not.toContain("coin_price_usd");
  });
});

describe("formatPrice", () => {
  it("shows whole-dollar levels plain and everything else with the cents that matter", () => {
    expect([57, 57.3, 1234.5, 0.5, 0.0312, 0.00001234].map(formatPrice)).toEqual(["$57", "$57.30", "$1,234.50", "$0.50", "$0.0312", "$0.00001234"]);
  });
});

describe("a level worded 'reaches'", () => {
  it("below the level it holds while the price stays under it; above, while it stays over; on it, nothing to reach", () => {
    expect(reachesOp(55, 57)).toBe("<");
    expect(reachesOp(60, 57)).toBe(">");
    expect(reachesOp(57, 57)).toBeNull();
  });

  it("resolves from the coin's price, and says why when it can't", () => {
    const prices = new Map<string, number | null>([["SOL", 55], ["BONK", null]]);
    expect(resolveReaches("SOL", 57, prices)).toEqual({ op: "<" });
    expect(resolveReaches("SOL", 50, prices)).toEqual({ op: ">" });
    expect(resolveReaches("SOL", 55, prices)).toEqual({ reason: "SOL is already at $55, so there is no level left to reach." });
    for (const missing of [resolveReaches("BONK", 1, prices), resolveReaches("JUP", 1, prices), resolveReaches("SOL", 57, null), resolveReaches("SOL", 57, undefined)]) {
      expect(missing).toEqual({ reason: expect.stringContaining("can't read") });
    }
  });
});

describe("a level already past", () => {
  it("is refused with where the price is and which side of the level", () => {
    expect(alreadyPastReason("SOL", 57.3, "<", 57)).toBe("SOL is already $57.30, above $57: this rule would break at once, so there is nothing to wait for.");
    expect(alreadyPastReason("SOL", 55, ">", 57)).toContain("SOL is already $55, below $57");
    expect(alreadyPastReason("SOL", 57, "<", 57)).toContain("already $57, at $57");
    expect(alreadyPastReason("SOL", 55, "<", 57)).toBeNull();
    expect(alreadyPastReason("SOL", 60, ">", 57)).toBeNull();
  });

  it("is refused for the whole check; unknown prices are refused; later prices are not judged here", () => {
    const prices = new Map<string, number | null>([["SOL", 57.3], ["JUP", null]]);
    expect(priceLevelRefusal(BELOW, prices)).toContain("SOL is already $57.30, above $57");
    expect(priceLevelRefusal(ABOVE, prices)).toBeNull();
    expect(priceLevelRefusal(BELOW, null)).toContain("can't read SOL's current price");
    expect(priceLevelRefusal(allOf(metric({ signal: "coin_price_usd", coin: "JUP", op: "<", threshold: 2 })), prices)).toContain("can't read JUP's current price");
    expect(priceLevelRefusal(BELOW, "later")).toBeNull();
    expect(priceLevelRefusal(allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 60 })), null)).toBeNull();
  });

  it("reads the prices of a snapshot's coins; none when the holdings were not read", () => {
    expect(coinPricesOf(sol(57.3))).toEqual(new Map([["SOL", 57.3]]));
    expect(coinPricesOf({ ...sol(1), holdings: { status: "unknown", reason: "x" } })).toBeNull();
  });
});
