import { describe, expect, it } from "vitest";
import {
  isSolanaAddress,
  shortenAddress,
} from "@/features/treasury/domain/solana-address";

const VALID = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";

describe("isSolanaAddress", () => {
  it("accepts a real address", () => {
    expect(isSolanaAddress(VALID)).toBe(true);
  });

  it("accepts the 32 and 44 character limits", () => {
    expect(isSolanaAddress("1".repeat(32))).toBe(true);
    expect(isSolanaAddress("1".repeat(44))).toBe(true);
  });

  it("rejects lengths outside 32-44", () => {
    expect(isSolanaAddress("1".repeat(31))).toBe(false);
    expect(isSolanaAddress("1".repeat(45))).toBe(false);
  });

  it("rejects characters outside base58 (0, O, I, l)", () => {
    for (const bad of ["0", "O", "I", "l"]) {
      expect(isSolanaAddress(VALID.slice(1) + bad)).toBe(false);
    }
  });

  it("rejects empty, spaced and punctuated text", () => {
    expect(isSolanaAddress("")).toBe(false);
    expect(isSolanaAddress(` ${VALID}`)).toBe(false);
    expect(isSolanaAddress(VALID.slice(0, 40) + "-abc")).toBe(false);
  });
});

describe("shortenAddress", () => {
  it("keeps four characters at each end", () => {
    expect(shortenAddress(VALID)).toBe("GAdn…bJA2");
  });

  it("returns short input unchanged", () => {
    expect(shortenAddress("abc")).toBe("abc");
  });
});
