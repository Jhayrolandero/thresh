import { describe, expect, it } from "vitest";

import { readCoinGeckoKey } from "@/features/treasury/data/coingecko/coingecko-env";

describe("readCoinGeckoKey", () => {
  it("returns the trimmed key", () => {
    expect(readCoinGeckoKey({ COIN_GECKO_KEY: " k " })).toBe("k");
  });

  it.each([{}, { COIN_GECKO_KEY: "" }, { COIN_GECKO_KEY: "   " }])("throws naming the var for %j", (env) => {
    expect(() => readCoinGeckoKey(env)).toThrow("COIN_GECKO_KEY is not set");
  });
});
