import { describe, expect, it } from "vitest";

import { detectPriceMoves, priceMoveKey, type HeldCoin } from "@/features/watch/domain/detect-price-moves";

const coin = (symbol: string, over: Partial<HeldCoin> = {}): HeldCoin => ({ symbol, coinId: symbol.toLowerCase(), sharePct: 30, valueUsd: 12_400, change24hPct: 12.34, ...over });
const NOW = new Date("2026-12-04T10:00:00Z");

describe("detectPriceMoves", () => {
  it("flags a held coin (at least 5% of the treasury) that moved at least 10% in 24h, up or down", () => {
    const moves = detectPriceMoves("t1", [coin("SOL"), coin("JTO", { change24hPct: -15.5, sharePct: 6 })], NOW);
    expect(moves.map((m) => m.draft.title)).toEqual(["SOL is up 12.3% in 24h.", "JTO is down 15.5% in 24h."]);
    expect(moves[0].draft.facts).toMatchObject({ kind: "price_move", direction: "up", changePct: "12.3%", sharePct: "30%", valueUsd: "$12,400", windowHours: 24, headlines: [] });
    expect(moves[0].coin.coinId).toBe("sol");
  });

  it("leaves out small holdings, small moves and coins with no 24h change", () => {
    const moves = detectPriceMoves("t1", [coin("A", { sharePct: 4.9 }), coin("B", { change24hPct: 9.9 }), coin("C", { change24hPct: null }), coin("D", { change24hPct: -10 })], NOW);
    expect(moves.map((m) => m.coin.symbol)).toEqual(["D"]);
  });

  it("keys per treasury, coin, UTC day, direction and 10-point band", () => {
    expect(priceMoveKey("t1", "SOL", 12.3, NOW)).toBe("t1:price:SOL:2026-12-04:up10");
    expect(priceMoveKey("t1", "SOL", 14.9, NOW)).toBe("t1:price:SOL:2026-12-04:up10");
    expect(priceMoveKey("t1", "SOL", 21, NOW)).toBe("t1:price:SOL:2026-12-04:up20");
    expect(priceMoveKey("t1", "SOL", -12.3, NOW)).toBe("t1:price:SOL:2026-12-04:down10");
    expect(priceMoveKey("t1", "SOL", 12.3, new Date("2026-12-05T00:00:01Z"))).toBe("t1:price:SOL:2026-12-05:up10");
  });
});
