import { describe, expect, it } from "vitest";

import { starterRules } from "@/features/rules/domain/starter-rules";

import { coin, snapshot } from "./snapshot-builder";

const texts = (s: Parameters<typeof starterRules>[0]) => starterRules(s).map((r) => r.text);

describe("starterRules", () => {
  it("a concentrated treasury with few stablecoins gets the cap and the floor too", () => {
    const s = snapshot({ coins: [coin({ symbol: "PYTH", sharePct: 99.7 }), coin({ symbol: "SOL", sharePct: 0.3 })] });
    expect(texts(s)).toEqual([
      "No single coin above 40% of the treasury",
      "Keep at least 30% in stablecoins",
      "Flag payments to new addresses over $2,500",
      "Tell us when a coin drops 15% in a day",
    ]);
  });

  it("a stablecoin-heavy treasury: no cap (the largest coin is a stablecoin), no floor", () => {
    const s = snapshot({ coins: [coin({ symbol: "USDC", sharePct: 80, stable: true }), coin({ symbol: "SOL", sharePct: 20 })] });
    expect(texts(s)).toEqual([
      "Flag payments to new addresses over $2,500",
      "Tell us when a coin drops 15% in a day",
      "Flag any payment above $10,000",
    ]);
  });

  it("unknown holdings: the rules that need no holdings", () => {
    const s = { ...snapshot({}), holdings: { status: "unknown" as const, reason: "x" } };
    expect(texts(s)).toHaveLength(3);
  });
});
