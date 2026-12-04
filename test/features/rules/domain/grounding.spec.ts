import { describe, expect, it } from "vitest";

import { allOf, metric, payments } from "@/features/rules/domain/check";
import { checkCoins, numbersIn, unheldCoins, ungroundedNumbers } from "@/features/rules/domain/grounding";

describe("numbersIn", () => {
  it.each([
    ["pay someone new more than 2k", [2000]],
    ["over $2,500", [2500]],
    ["above 1.5 million", [1_500_000]],
    ["$3m or 15% in a day", [3_000_000, 15]],
    ["10 bn", [10_000_000_000]],
    ["40%", [40]],
    ["no numbers here", []],
    // A number glued to a word that is not a multiplier ("3x", "24h") is not read:
    // a check using it is then rejected, never saved with a made-up limit.
    ["3x in 24h", []],
  ])("%s", (text, expected) => {
    expect(numbersIn(text)).toEqual(expected);
  });
});

describe("ungroundedNumbers: the compiler may only use the member's numbers", () => {
  it("a 15% drop may be written as -15", () => {
    const check = allOf(metric({ signal: "coin_change", coin: "SOL", window: "24h", op: ">", threshold: -15 }));
    expect(ungroundedNumbers(check, "if SOL drops 15% in a day")).toEqual([]);
  });

  it("flags a limit the member never wrote", () => {
    const check = allOf(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 50 }));
    expect(ungroundedNumbers(check, "don't let one coin dominate")).toEqual([50]);
  });

  it("payment amounts and closeAt count; 0 needs no source", () => {
    const check = allOf(
      payments({ field: "amount_usd", op: ">", value: 2000 }),
      metric({ signal: "total_change", window: "24h", op: ">", threshold: 0, closeAt: -3 }),
    );
    expect(ungroundedNumbers(check, "more than 2k")).toEqual([-3]);
  });
});

describe("coins", () => {
  const check = allOf(
    metric({ signal: "coin_change", coin: "BONK", window: "24h", op: ">", threshold: -20 }),
    metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 }),
    payments({ field: "token", op: "=", value: "JUP" }),
  );

  it('lists named tickers, never "any"', () => {
    expect(checkCoins(check)).toEqual(["BONK", "JUP"]);
  });

  it("unheld tickers", () => {
    expect(unheldCoins(check, new Set(["SOL", "BONK"]))).toEqual(["JUP"]);
  });
});
