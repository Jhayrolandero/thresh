import { describe, expect, it } from "vitest";

import { COINGECKO_ATTRIBUTION, withCoinGeckoAttribution } from "@/features/treasury/domain/attribution";

describe("withCoinGeckoAttribution", () => {
  it("adds the credit as the last line", () => {
    expect(withCoinGeckoAttribution("SOL is $57.")).toBe(`SOL is $57.\n\n${COINGECKO_ATTRIBUTION}`);
  });

  it("keeps one credit when the model already wrote it (plain, bold, with a dot, any case)", () => {
    for (const copy of [COINGECKO_ATTRIBUTION, "**Data by CoinGecko API**", "Data by CoinGecko API.", "data by coingecko api"]) {
      expect(withCoinGeckoAttribution(`News:\n- Fear and Greed hit a low\n\n${copy}\n`)).toBe(`News:\n- Fear and Greed hit a low\n\n${COINGECKO_ATTRIBUTION}`);
    }
  });

  it("leaves sentences that only mention CoinGecko alone", () => {
    expect(withCoinGeckoAttribution("Prices come from CoinGecko.")).toBe(`Prices come from CoinGecko.\n\n${COINGECKO_ATTRIBUTION}`);
  });
});
