import { describe, expect, it } from "vitest";

import { MAX_CANDIDATES, extractCandidates, isAddressBytes } from "@/features/treasury/domain/address-candidates";
import { decodeBase58, encodeBase58 } from "@/features/treasury/domain/base58";

const PYTH_VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const PYTH_MULTISIG = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";
const SYSTEM = "11111111111111111111111111111111";
// A real transaction signature (88 characters, 64 bytes).
const SIGNATURE = "3uC1smBDLJumaqjLcHJ6Hht73xLK76Jq4a5fsZpU4QEQmsdZYo5gnnhmAu2jTh1Cb2NsdCV2eVLhKA1epZ22f8uY";

describe("base58", () => {
  it("round-trips a 32-byte address, leading ones included", () => {
    for (const address of [PYTH_VAULT, SYSTEM]) {
      const bytes = decodeBase58(address);
      expect(bytes).toHaveLength(32);
      expect(encodeBase58(bytes!)).toBe(address);
    }
  });

  it("returns null for characters outside the alphabet", () => {
    expect(decodeBase58("0OIl")).toBeNull();
  });
});

describe("isAddressBytes", () => {
  it("needs exactly 32 bytes, not just the 32-44 character shape", () => {
    expect(isAddressBytes(PYTH_VAULT)).toBe(true);
    expect(isAddressBytes("z".repeat(44))).toBe(false); // 44 chars of z is more than 32 bytes
  });
});

describe("extractCandidates", () => {
  it("finds nothing in garbage", () => {
    expect(extractCandidates("asdsada")).toEqual([]);
    expect(extractCandidates("")).toEqual([]);
  });

  it("trims padding around a bare address", () => {
    expect(extractCandidates(`  ${PYTH_VAULT}  `)).toEqual([{ address: PYTH_VAULT, source: "text" }]);
  });

  it("finds an address inside a sentence", () => {
    expect(extractCandidates(`watch ${PYTH_VAULT} please`)).toEqual([{ address: PYTH_VAULT, source: "text" }]);
    expect(extractCandidates(`Watch this one: ${PYTH_VAULT}. Thanks`)).toEqual([{ address: PYTH_VAULT, source: "text" }]);
  });

  it("takes the address from a Squads app link", () => {
    expect(extractCandidates(`https://app.squads.so/squads/${PYTH_MULTISIG}/home`)).toEqual([
      { address: PYTH_MULTISIG, source: "squads_link" },
    ]);
    expect(extractCandidates(`see app.squads.so/squads/${PYTH_MULTISIG}/transactions`)[0]?.source).toBe("squads_link");
  });

  it("does not slice an address out of a longer base58 run (a signature)", () => {
    expect(extractCandidates(SIGNATURE)).toEqual([]);
  });

  it("keeps text order, drops duplicates and caps the count", () => {
    const text = `${PYTH_MULTISIG} ${PYTH_VAULT} ${PYTH_MULTISIG}`;
    expect(extractCandidates(text).map((c) => c.address)).toEqual([PYTH_MULTISIG, PYTH_VAULT]);

    const many = Array.from({ length: 5 }, (_, i) => encodeBase58(Uint8Array.from({ length: 32 }, () => i + 1))).join(" ");
    expect(extractCandidates(many)).toHaveLength(MAX_CANDIDATES);
  });
});
