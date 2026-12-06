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
    expect(evaluateCheck(BELOW, shared)).toMatchObject({ status: "unknown", detail: "Two or more tokens held here are called SOL (one may be a lookalike), so Thresh can't tell which price to check." });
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
    expect(resolveReaches("WIF", 1, prices)).toEqual({ reason: "Two or more tokens held here are called WIF (one may be a lookalike), so Thresh can't tell which price to check." });
    expect(resolveReaches("SOL", 57, prices)).toEqual({ op: "<" });
    expect(resolveReaches("SOL", 50, prices)).toEqual({ op: ">" });
    expect(resolveReaches("SOL", 55, prices)).toEqual({ reason: "SOL is already at $55, so there is no level left to reach." });
    for (const missing of [resolveReaches("BONK", 1, prices), resolveReaches("JUP", 1, prices), resolveReaches("SOL", 57, null), resolveReaches("SOL", 57, undefined)]) {
      expect(missing).toEqual({ reason: expect.stringContaining("can't read") });
    }
  });
});

describe("a level already past", () => {
  /** The treasury as the tick reads it: SOL at a price, with a share of the treasury. */
  const at = (price: number | null | "shared", sharePct = 20) =>
    snapshot({
      coins: [
        coin({ symbol: "SOL", sharePct, priceUsd: price === "shared" ? null : price, ...(price === "shared" ? { tickerShared: true as const } : {}) }),
        coin({ symbol: "USDC", sharePct: 100 - sharePct, stable: true, priceUsd: 1 }),
      ],
    });
  const BAND = (mode: "all" | "any") => ({
    ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_price_usd", coin: "SOL", op: ">", threshold: 60 })),
    mode,
  });
  const MIXED = (mode: "all" | "any") => ({
    ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_share", coin: "SOL", op: "<=", threshold: 40 })),
    mode,
  });

  it("is refused with where the price is and which side of the level", () => {
    expect(priceLevelRefusal(BELOW, at(57.3))).toBe("SOL is already $57.30, above $57: this rule would break at once, so there is nothing to wait for.");
    expect(priceLevelRefusal(ABOVE, at(55))).toContain("SOL is already $55, below $57");
    expect(priceLevelRefusal(BELOW, at(57))).toContain("already $57, at $57");
    expect(priceLevelRefusal(BELOW, at(55))).toBeNull();
    expect(priceLevelRefusal(ABOVE, at(60))).toBeNull();
  });

  it("is judged on the whole check with its mode: an 'any' band holds between its levels, an 'all' band can't", () => {
    // "SOL < $57 OR SOL > $60" at $55: the first term holds, so the rule holds. Both fail only inside the band.
    expect(priceLevelRefusal(BAND("any"), at(55))).toBeNull();
    expect(priceLevelRefusal(BAND("any"), at(65))).toBeNull();
    expect(priceLevelRefusal(BAND("any"), at(58))).toContain("SOL is already $58");
    // "SOL < $57 AND SOL > $60" can never hold: always broken.
    expect(priceLevelRefusal(BAND("all"), at(55))).toContain("SOL is already $55, below $60");
    expect(priceLevelRefusal(BAND("all"), at(65))).toContain("SOL is already $65, above $57");
  });

  it("a mixed 'any' check is judged on the full snapshot: broken only when the price level AND the other terms all fail", () => {
    // SOL $60 and 100% share: price < 57 fails, share <= 40 fails: broken.
    expect(priceLevelRefusal(MIXED("any"), at(60, 100))).toContain("SOL is already $60, above $57");
    // The share term holds at 20%: the rule holds, whatever the price.
    expect(priceLevelRefusal(MIXED("any"), at(60, 20))).toBeNull();
    // Mode all: the price level failing is enough; a share breach alone also breaks it, and is said in the evaluator's words.
    expect(priceLevelRefusal(MIXED("all"), at(60, 20))).toContain("SOL is already $60, above $57");
    expect(priceLevelRefusal(MIXED("all"), at(55, 100))).toBe("SOL's share of the treasury is 100%, past the 40% limit. This rule would break at once, so there is nothing to wait for.");
  });

  it("an unread term that might still hold the rule keeps it from being called broken", () => {
    const week = { ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_change", coin: "SOL", window: "7d", op: ">", threshold: -15 })), mode: "any" as const };
    expect(priceLevelRefusal(week, at(60))).toBeNull();
  });

  it("is refused for unknown prices, for a ticker two or more tokens share, and an unread treasury; left alone for later", () => {
    expect(priceLevelRefusal(BELOW, null)).toContain("can't read SOL's current price");
    expect(priceLevelRefusal(BELOW, at(null))).toContain("can't read SOL's current price");
    expect(priceLevelRefusal(BELOW, at("shared"))).toBe(
      "Two or more tokens held here are called SOL (one may be a lookalike), so Thresh can't tell which price to check.",
    );
    expect(priceLevelRefusal(BELOW, { ...at(55), holdings: { status: "unknown", reason: "CoinGecko is down." } })).toContain("can't read SOL's current price");
    expect(priceLevelRefusal(BELOW, "later")).toBeNull();
    expect(priceLevelRefusal(allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 60 })), null)).toBeNull();
  });

  it("reads the prices of a snapshot's coins, 'shared' for a shared ticker; none when the holdings were not read", () => {
    expect(coinPricesOf(sol(57.3))).toEqual(new Map([["SOL", 57.3]]));
    expect(coinPricesOf(at("shared"))).toEqual(new Map<string, number | "shared">([["SOL", "shared"], ["USDC", 1]]));
    expect(coinPricesOf({ ...sol(1), holdings: { status: "unknown", reason: "x" } })).toBeNull();
  });
});

describe("turning a price-level rule back on", () => {
  const at = (price: number | null, sharePct = 20) => snapshot({ coins: [coin({ symbol: "SOL", sharePct, priceUsd: price }), coin({ symbol: "USDC", sharePct: 100 - sharePct, stable: true, priceUsd: 1 })] });

  it("is refused while the price is still past the level, with the side it is on", () => {
    expect(reEnableRefusal(BELOW, at(60))).toBe("SOL is still above $57; change the level or wait until it's back under.");
    expect(reEnableRefusal(ABOVE, at(50))).toBe("SOL is still below $57; change the level or wait until it's back over.");
    expect(reEnableRefusal(BELOW, at(57))).toBe("SOL is still at $57; change the level or wait until it's back under.");
  });

  it("is allowed once the price is back on the right side, and for rules with no price level", () => {
    expect(reEnableRefusal(BELOW, at(55))).toBeNull();
    expect(reEnableRefusal(ABOVE, at(60))).toBeNull();
    expect(reEnableRefusal(allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 60 })), null)).toBeNull();
  });

  it("is judged on the whole check: a mixed 'any' rule is refused only when everything fails at once", () => {
    const mixed = { ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_share", coin: "SOL", op: "<=", threshold: 40 })), mode: "any" as const };
    expect(reEnableRefusal(mixed, at(60, 100))).toBe("SOL is still above $57; change the level or wait until it's back under.");
    expect(reEnableRefusal(mixed, at(60, 20))).toBeNull();
    const band = { ...allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }), metric({ signal: "coin_price_usd", coin: "SOL", op: ">", threshold: 60 })), mode: "any" as const };
    expect(reEnableRefusal(band, at(55))).toBeNull();
  });

  it("is refused, saying why, when the treasury can't be read or the price is unknown", () => {
    expect(reEnableRefusal(BELOW, null)).toContain("can't turn this rule back on");
    expect(reEnableRefusal(BELOW, at(null))).toContain("can't read SOL's current price");
    expect(reEnableRefusal(BELOW, snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100, priceUsd: null, tickerShared: true })] }))).toContain("lookalike");
  });
});
