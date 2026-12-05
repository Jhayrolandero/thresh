import { describe, expect, it } from "vitest";

import { pickCoin } from "@/features/agent/domain/coin-pick";

const coin = (coinId: string, symbol: string, name: string, rank: number | null) => ({ coinId, symbol, name, rank });
const SOL = [coin("solana", "SOL", "Solana", 7), coin("solv-protocol", "SOLV", "Solv Protocol", 681)];
const LUNA = [coin("terra-luna", "LUNC", "Terra Luna Classic", 143), coin("terra-luna-2", "LUNA", "Terra", 733), coin("luna-by-virtuals", "LUNA", "Luna by Virtuals", 2185)];

describe("pickCoin", () => {
  it("resolves a ticker to the one coin that has it (sol is Solana)", () => {
    expect(pickCoin("sol", SOL)).toEqual({ status: "found", coin: SOL[0] });
    expect(pickCoin(" SOL ", SOL)).toEqual({ status: "found", coin: SOL[0] });
  });

  it("resolves a name, ignoring case", () => {
    expect(pickCoin("solana", SOL)).toEqual({ status: "found", coin: SOL[0] });
  });

  it("takes the best-ranked of two lookalikes when the other is far behind", () => {
    const matches = [coin("a", "XYZ", "Xyz", 10), coin("b", "XYZ", "Xyz Two", 900), coin("c", "XYZ", "Xyz Three", null)];
    expect(pickCoin("xyz", matches)).toEqual({ status: "found", coin: matches[0] });
  });

  it("calls close ranks ambiguous and lists the options", () => {
    const pick = pickCoin("luna", LUNA);
    expect(pick.status).toBe("ambiguous");
    expect(pick.status === "ambiguous" && pick.coins.map((c) => c.coinId)).toEqual(["terra-luna-2", "luna-by-virtuals"]);
  });

  it("is ambiguous when no lookalike has a rank to tell them apart", () => {
    const matches = [coin("a", "ZZ", "Zz One", null), coin("b", "ZZ", "Zz Two", null)];
    expect(pickCoin("zz", matches).status).toBe("ambiguous");
  });

  it("offers the nearest results when nothing matches exactly", () => {
    expect(pickCoin("so", SOL)).toEqual({ status: "not_found", suggestions: SOL });
    expect(pickCoin("so", [])).toEqual({ status: "not_found", suggestions: [] });
  });
});
