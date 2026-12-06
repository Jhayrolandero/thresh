import { describe, expect, it } from "vitest";

import { metric, payments, type Check } from "@/features/rules/domain/check";
import { shareLimitOf } from "@/features/rules/domain/share-limit";

const check = (...terms: Check["terms"]): Check => ({ version: 1, mode: "all", terms });

describe("shareLimitOf", () => {
  it("a single coin_share cap: the coin and the limit in percent", () => {
    expect(shareLimitOf(check(metric({ signal: "coin_share", coin: "SOL", op: "<=", threshold: 65 })))).toEqual({ asset: "SOL", limitPct: 65 });
    expect(shareLimitOf(check(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 40 })))).toEqual({ asset: "SOL", limitPct: 40 });
  });

  it("'any coin' is a share rule too, with no coin of its own (the reading names the worst coin)", () => {
    expect(shareLimitOf(check(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 })))).toEqual({ asset: null, limitPct: 40 });
  });

  it("anything else is not one: a floor, a second term, another signal, a payments rule", () => {
    expect(shareLimitOf(check(metric({ signal: "coin_share", coin: "SOL", op: ">=", threshold: 10 })))).toBeNull();
    expect(shareLimitOf(check(metric({ signal: "coin_share", coin: "SOL", op: "<=", threshold: 65 }), metric({ signal: "coin_share", coin: "USDC", op: ">=", threshold: 5 })))).toBeNull();
    expect(shareLimitOf(check(metric({ signal: "coin_price_usd", coin: "SOL", op: "<=", threshold: 65 })))).toBeNull();
    expect(shareLimitOf(check(payments({ field: "amount_usd", op: ">", value: 2000 })))).toBeNull();
  });
});
