import { describe, expect, it } from "vitest";

import { allOf, metric, parseCheck } from "@/features/rules/domain/check";
import { describeCheck, ONE_SHOT_NOTE } from "@/features/rules/domain/describe";
import { evaluateCheck } from "@/features/rules/domain/evaluate";
import { formatPrice } from "@/features/rules/domain/format";
import { coinPricesOf, priceLevelRefusal, reEnableRefusal, reachesOp, resolveReaches } from "@/features/rules/domain/price-level";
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

  it("is unknown for a ticker two held tokens share, never one price chosen", () => {
    const shared = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100, priceUsd: null, tickerShared: true })] });
    expect(evaluateCheck(BELOW, shared)).toMatchObject({ status: "unknown", detail: "Two tokens are called SOL: Thresh can't tell which price to check." });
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
    const prices = new Map<string, number | null | "shared">([["SOL", 55], ["BONK", null], ["WIF", "shared"]]);
    expect(resolveReaches("WIF", 1, prices)).toEqual({ reason: "Two tokens are called WIF: Thresh can't tell which price to check." });
    expect(resolveReaches("SOL", 57, prices)).toEqual({ op: "<" });
    expect(resolveReaches("SOL", 50, prices)).toEqual({ op: ">" });
    expect(resolveReaches("SOL", 55, prices)).toEqual({ reason: "SOL is already at $55, so there is no level left to reach." });
    for (const missing of [resolveReaches("BONK", 1, prices), resolveReaches("JUP", 1, prices), resolveReaches("SOL", 57, null), resolveReaches("SOL", 57, undefined)]) {
      expect(missing).toEqual({ reason: expect.stringContaining("can't read") });
    }
  });
});

describe("a level already past", () => {
  const prices = (price: number | null | "shared") => new Map<string, number | null | "shared">([["SOL", price]]);
  const BAND = (mode: "all" | "any") => ({
    ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_price_usd", coin: "SOL", op: ">", threshold: 60 })),
    mode,
  });

  it("is refused with where the price is and which side of the level", () => {
    expect(priceLevelRefusal(BELOW, prices(57.3))).toBe("SOL is already $57.30, above $57: this rule would break at once, so there is nothing to wait for.");
    expect(priceLevelRefusal(ABOVE, prices(55))).toContain("SOL is already $55, below $57");
    expect(priceLevelRefusal(BELOW, prices(57))).toContain("already $57, at $57");
    expect(priceLevelRefusal(BELOW, prices(55))).toBeNull();
    expect(priceLevelRefusal(ABOVE, prices(60))).toBeNull();
  });

  it("is judged on the whole check with its mode: an 'any' band holds between its levels, an 'all' band can't", () => {
    // "SOL < $57 OR SOL > $60" at $55: the first term holds, so the rule holds. Both fail only inside the band.
    expect(priceLevelRefusal(BAND("any"), prices(55))).toBeNull();
    expect(priceLevelRefusal(BAND("any"), prices(65))).toBeNull();
    expect(priceLevelRefusal(BAND("any"), prices(58))).toContain("SOL is already $58");
    // "SOL < $57 AND SOL > $60" can never hold: always broken.
    expect(priceLevelRefusal(BAND("all"), prices(55))).toContain("SOL is already $55, below $60");
    expect(priceLevelRefusal(BAND("all"), prices(65))).toContain("SOL is already $65, above $57");
  });

  it("an 'any' rule with a term that isn't a price level can't be called broken by the prices alone", () => {
    const mixed = { ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_share", coin: "SOL", op: "<=", threshold: 40 })), mode: "any" as const };
    expect(priceLevelRefusal(mixed, prices(60))).toBeNull();
    expect(priceLevelRefusal({ ...mixed, mode: "all" }, prices(60))).toContain("SOL is already $60, above $57");
  });

  it("is refused for unknown prices, for a ticker two tokens share, and left alone when prices are for later", () => {
    const some = new Map<string, number | null | "shared">([["SOL", 57.3], ["JUP", null]]);
    expect(priceLevelRefusal(BELOW, null)).toContain("can't read SOL's current price");
    expect(priceLevelRefusal(allOf(metric({ signal: "coin_price_usd", coin: "JUP", op: "<", threshold: 2 })), some)).toContain("can't read JUP's current price");
    expect(priceLevelRefusal(BELOW, prices("shared"))).toBe("Two tokens are called SOL: Thresh can't tell which price to check.");
    expect(priceLevelRefusal(BELOW, "later")).toBeNull();
    expect(priceLevelRefusal(allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 60 })), null)).toBeNull();
  });

  it("reads the prices of a snapshot's coins, 'shared' for a shared ticker; none when the holdings were not read", () => {
    expect(coinPricesOf(sol(57.3))).toEqual(new Map([["SOL", 57.3]]));
    expect(coinPricesOf(snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100, priceUsd: null, tickerShared: true })] }))).toEqual(new Map([["SOL", "shared"]]));
    expect(coinPricesOf({ ...sol(1), holdings: { status: "unknown", reason: "x" } })).toBeNull();
  });
});

describe("turning a price-level rule back on", () => {
  const prices = (price: number | null | "shared") => new Map<string, number | null | "shared">([["SOL", price]]);

  it("is refused while the price is still past the level, with the side it is on", () => {
    expect(reEnableRefusal(BELOW, prices(60))).toBe("SOL is still above $57; change the level or wait until it's back under.");
    expect(reEnableRefusal(ABOVE, prices(50))).toBe("SOL is still below $57; change the level or wait until it's back over.");
    expect(reEnableRefusal(BELOW, prices(57))).toBe("SOL is still at $57; change the level or wait until it's back under.");
  });

  it("is allowed once the price is back on the right side, and for rules with no price level", () => {
    expect(reEnableRefusal(BELOW, prices(55))).toBeNull();
    expect(reEnableRefusal(ABOVE, prices(60))).toBeNull();
    expect(reEnableRefusal(allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 60 })), null)).toBeNull();
  });

  it("is refused, saying why, when the price can't be read or a ticker is shared; judged by the check's mode", () => {
    expect(reEnableRefusal(BELOW, null)).toContain("can't turn this rule back on");
    expect(reEnableRefusal(BELOW, prices(null))).toContain("can't read SOL's current price");
    expect(reEnableRefusal(BELOW, prices("shared"))).toContain("Two tokens are called SOL");
    const band = { ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_price_usd", coin: "SOL", op: ">", threshold: 60 })), mode: "any" as const };
    expect(reEnableRefusal(band, prices(55))).toBeNull();
  });
});
