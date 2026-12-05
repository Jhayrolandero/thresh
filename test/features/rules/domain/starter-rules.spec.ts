import { describe, expect, it } from "vitest";

import { defaultPick, starterCandidates, starterRules } from "@/features/rules/domain/starter-rules";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";

import { coin, snapshot } from "./snapshot-builder";
import { ALL_STABLE, JITO_LIKE, NO_HOLDINGS, SMALL, withTotal } from "./starter-snapshots";

const texts = (s: RuleSnapshot) => starterRules(s).map((r) => r.text);

describe("starterRules", () => {
  it("a Jito-like treasury: one rule per family, fitted to its top coin and size", () => {
    expect(starterRules(JITO_LIKE)).toEqual([
      { text: "No single coin above 40% of the treasury", check: expect.objectContaining({ terms: [expect.objectContaining({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 })] }) },
      { text: "Keep at least 30% in stablecoins", check: expect.objectContaining({ terms: [expect.objectContaining({ signal: "stable_share", op: ">=", threshold: 30 })] }) },
      { text: "Tell us if JTO drops 10% in a day", check: expect.objectContaining({ terms: [expect.objectContaining({ signal: "coin_change", coin: "JTO", window: "24h", op: ">", threshold: -10 })] }) },
      {
        text: "Flag payments to new addresses over $25,000",
        check: expect.objectContaining({
          terms: [{ type: "payments", where: [{ field: "amount_usd", op: ">", value: 25_000 }, { field: "to_new_address", op: "=", value: true }] }],
        }),
      },
    ]);
  });

  it("an all-stablecoin treasury: no Mix or Price rule, a floor fitted below its share, a depeg watch, and the payment rules fill in", () => {
    expect(texts(ALL_STABLE)).toEqual([
      "Keep at least 90% in stablecoins",
      "Tell us if USDC drops 2% in a day",
      "Flag payments to new addresses over $500",
      "Flag any payment above $1,000",
    ]);
  });

  it("a small treasury: the payment limits are clamped to their minimums", () => {
    expect(texts(SMALL)).toEqual([
      "No single coin above 40% of the treasury",
      "Keep at least 30% in stablecoins",
      "Tell us if SOL drops 10% in a day",
      "Flag payments to new addresses over $500",
    ]);
  });

  it("a top coin between 25% and 40%: a cap just above where it is now", () => {
    const s = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 32 }), coin({ symbol: "JUP", sharePct: 30 }), coin({ symbol: "USDC", sharePct: 38, stable: true })] });
    expect(texts(s)[0]).toBe("Keep SOL at or below 40% of the treasury");
  });

  it("a large treasury: the payment limits are clamped to their maximums", () => {
    const s = withTotal(ALL_STABLE, 1_000_000_000);
    expect(texts(s)).toContain("Flag payments to new addresses over $250,000");
    expect(texts(s)).toContain("Flag any payment above $1,000,000");
  });

  it("no holdings: the rules that need none", () => {
    expect(texts(NO_HOLDINGS)).toEqual(["Flag payments to new addresses over $2,500", "Tell us when a coin drops 15% in a day", "Flag any payment above $10,000"]);
    expect(texts(snapshot({}))).toEqual(texts(NO_HOLDINGS));
  });

  it("the pool: every candidate that applies, with a stable id that names the rule and never a coin", () => {
    const pool = starterCandidates(JITO_LIKE);
    expect(pool.map((c) => [c.id, c.family])).toEqual([
      ["mix-cap-40", "Mix"],
      ["mix-top-limit", "Mix"],
      ["stable-floor", "Stablecoins"],
      ["price-top-24h", "Price"],
      ["price-top-7d", "Price"],
      ["pay-new-payee", "Payments"],
      ["pay-large", "Payments"],
    ]);
    expect(new Set(pool.map((c) => c.id)).size).toBe(pool.length);
    expect(starterCandidates(withTotal(JITO_LIKE, 1_000_000)).map((c) => c.id)).toEqual(pool.map((c) => c.id));
  });

  it("starterRules is the default pick of the pool; no holdings: no pool", () => {
    expect(starterRules(JITO_LIKE).map((r) => r.text)).toEqual(defaultPick(starterCandidates(JITO_LIKE)).map((c) => c.text));
    expect(starterCandidates(NO_HOLDINGS)).toEqual([]);
  });

  it("is deterministic: the same snapshot twice gives the same rules", () => {
    for (const s of [JITO_LIKE, ALL_STABLE, SMALL, NO_HOLDINGS]) expect(starterRules(s)).toEqual(starterRules(s));
  });
});
