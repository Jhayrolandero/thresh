import { describe, expect, it } from "vitest";

import { decimalString, rawToAmount } from "@/features/treasury/data/coingecko/decimal";

describe("rawToAmount", () => {
  it.each([
    ["15898879813", 6, 15898.879813],
    ["964296034", 9, 0.964296034],
    ["5", 6, 0.000005],
    ["42", 0, 42],
    ["0", 9, 0],
  ])("%s with %i decimals is %d", (raw, decimals, expected) => {
    expect(rawToAmount(raw, decimals)).toBe(expected);
  });

  it("keeps precision for raw amounts above 2^53", () => {
    // 2^53 = 9007199254740992; Number(raw) / 1e5 would already be off here.
    expect(rawToAmount("90071992547409931", 5)).toBe(900719925474.09931);
  });

  it("rejects a non-integer raw amount", () => {
    expect(() => rawToAmount("1.5", 2)).toThrow(RangeError);
  });
});

describe("decimalString", () => {
  it("parses decimal strings", () => {
    expect(decimalString.parse("3338264.57438151")).toBe(3338264.57438151);
  });

  it.each(["", "  ", "abc", "NaN", "Infinity"])("rejects %j", (value) => {
    expect(decimalString.safeParse(value).success).toBe(false);
  });

  it("does not turn null into 0", () => {
    expect(decimalString.nullable().parse(null)).toBeNull();
    expect(decimalString.safeParse(null).success).toBe(false);
  });
});
