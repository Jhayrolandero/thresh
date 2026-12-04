import { describe, expect, it } from "vitest";

import { formatUnits, parseUnits, scaleUp } from "@/features/vote-drafts/domain/token-amount";

describe("token amounts", () => {
  it("formats raw units, trailing zeros dropped, rounded down", () => {
    expect(formatUnits(BigInt(3_762_000), 9)).toBe("0.003762");
    expect(formatUnits(BigInt(247_640), 6)).toBe("0.24764");
    expect(formatUnits(BigInt(1_500_000_000), 9)).toBe("1.5");
    expect(formatUnits(BigInt(1_234_567_891), 9)).toBe("1.234567");
    expect(formatUnits(BigInt(0), 6)).toBe("0");
  });

  it("shows a dust amount by its significant digits, never as 0", () => {
    expect(formatUnits(BigInt(5), 9)).toBe("0.000000005");
  });

  it("parses a plain decimal to raw units, rounded down; anything else is null", () => {
    expect(parseUnits("12.5", 6)).toBe(BigInt(12_500_000));
    expect(parseUnits("0.0000001", 6)).toBe(BigInt(0));
    expect(parseUnits("3", 9)).toBe(BigInt(3_000_000_000));
    expect(parseUnits("-1", 6)).toBeNull();
    expect(parseUnits("1e3", 6)).toBeNull();
  });

  it("scales up, rounding up, and clamps the fraction to [0, 1]", () => {
    expect(scaleUp(BigInt(10), 0.25)).toBe(BigInt(3));
    expect(scaleUp(BigInt(1_000_000_000), 0.5)).toBe(BigInt(500_000_000));
    expect(scaleUp(BigInt(100), 2)).toBe(BigInt(100));
    expect(scaleUp(BigInt(100), -1)).toBe(BigInt(0));
  });
});
