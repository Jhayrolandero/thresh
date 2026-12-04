import { describe, expect, it } from "vitest";

import { JITO_VAULT, PYTH_OPS_VAULT } from "@/features/treasury/domain/public-treasuries";
import { defaultLabel, fallbackLabel, parseLabel } from "@/features/treasury/domain/treasury-label";

describe("parseLabel", () => {
  it("trims, and accepts 1 to 60 characters", () => {
    expect(parseLabel("  Ops Squad  ")).toBe("Ops Squad");
    expect(parseLabel("a")).toBe("a");
    expect(parseLabel("x".repeat(60))).toBe("x".repeat(60));
  });

  it("refuses an empty, blank, too long or non-text name", () => {
    expect(parseLabel("")).toBeNull();
    expect(parseLabel("   ")).toBeNull();
    expect(parseLabel("x".repeat(61))).toBeNull();
    expect(parseLabel(" " + "x".repeat(61) + " ")).toBeNull();
    expect(parseLabel(42)).toBeNull();
    expect(parseLabel(null)).toBeNull();
  });
});

describe("defaultLabel", () => {
  it("is the public name of a known treasury", () => {
    expect(defaultLabel(JITO_VAULT)).toBe("Jito Foundation");
    expect(defaultLabel(PYTH_OPS_VAULT)).toBe("Pyth operations");
  });

  it("is Treasury <short> for any other address", () => {
    const other = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
    expect(defaultLabel(other)).toBe("Treasury 3dnr…LTzc");
    expect(fallbackLabel(PYTH_OPS_VAULT)).toBe("Treasury GAdn…bJA2");
  });
});
