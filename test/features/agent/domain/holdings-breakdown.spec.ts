import { describe, expect, it } from "vitest";

import { BREAKDOWN_LISTED, breakdownOf } from "@/features/agent/domain/holdings-breakdown";
import type { HoldingsSnapshot } from "@/features/treasury/application/holdings-source";

import { holding } from "../../treasury/domain/holding-builder";

const snapshot = (holdings: ReturnType<typeof holding>[], over: Partial<HoldingsSnapshot> = {}): HoldingsSnapshot => ({
  holdings,
  totalValueUsd: holdings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0),
  holdingCount: holdings.length,
  truncated: false,
  ...over,
});

describe("breakdownOf", () => {
  it("lists symbol, amount, value and share, largest value first", () => {
    const result = breakdownOf(
      snapshot([
        holding({ symbol: "USDC", balance: 2500, valueUsd: 2500 }),
        holding({ symbol: "SOL", balance: 30, valueUsd: 7500 }),
      ]),
    );
    expect(result.totalValueUsd).toBe("$10,000");
    expect(result.coins).toEqual([
      { symbol: "SOL", amount: "30", valueUsd: "$7,500", share: "75%" },
      { symbol: "USDC", amount: "2,500", valueUsd: "$2,500", share: "25%" },
    ]);
    expect(result.moreCount).toBe(0);
  });

  it("shows the top ten and counts the rest, from the holding count (unpriced coins are in the rest)", () => {
    const coins = Array.from({ length: 12 }, (_, i) => holding({ symbol: `C${i}`, balance: 1, valueUsd: 100 - i }));
    const result = breakdownOf(snapshot([...coins, holding({ symbol: "JUNK", valueUsd: null })]));
    expect(result.coins).toHaveLength(BREAKDOWN_LISTED);
    expect(result.coins[0].symbol).toBe("C0");
    expect(result.moreCount).toBe(3);
    expect(result.coins.map((c) => c.symbol)).not.toContain("JUNK");
  });

  it("says when CoinGecko counts more holdings than were read", () => {
    expect(breakdownOf(snapshot([holding({ valueUsd: 5 })], { holdingCount: 150, truncated: true }))).toMatchObject({ moreCount: 149, truncated: true });
  });
});
