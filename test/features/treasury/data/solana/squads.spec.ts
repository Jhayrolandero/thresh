import { describe, expect, it } from "vitest";

import { findProgramAddress, isOnCurve } from "@/features/treasury/data/solana/program-address";
import {
  MULTISIG_DISCRIMINATOR,
  SQUADS_V4_PROGRAM_ID,
  decodeSquadsMultisig,
  deriveSquadsVault,
} from "@/features/treasury/data/solana/squads";
import { decodeBase58 } from "@/features/treasury/domain/base58";

import { solanaFixture } from "./fake-rpc";

// Multisig -> vault 0 pairs confirmed on mainnet (docs/product/research/public-treasuries.md).
const VAULT_PAIRS = [
  ["F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW", "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2"], // Pyth ops
  ["AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65", "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ"], // Jito
  ["tr8rgazUrZzgdkfc6Q622nVJHMMzh29trdBE2uBHb4u", "FytDrVzDybM1TwFQPGb8qaxZR7dBCzNeqT3vtQsceZQK"], // Raydium upgrade
  ["CWweghh3o9Lg1kjiQxNiEZiFNFa6YungDWz35zhZEgCn", "7SK8JMBUdStZdGVZGKaRmMV3zSaUUZ6YekuYAyWZY3hy"], // Jito delegation
] as const;

function accountData(name: string): Uint8Array {
  const recorded = solanaFixture(name) as { response: { result: { value: { data: [string, string] } } } };
  return Uint8Array.from(Buffer.from(recorded.response.result.value.data[0], "base64"));
}

describe("deriveSquadsVault", () => {
  it.each(VAULT_PAIRS)("derives vault 0 of %s", (multisig, vault) => {
    expect(deriveSquadsVault(multisig, 0)).toBe(vault);
  });

  it("gives a different address per vault index", () => {
    expect(deriveSquadsVault(VAULT_PAIRS[0][0], 1)).not.toBe(VAULT_PAIRS[0][1]);
  });
});

describe("findProgramAddress", () => {
  it("skips on-curve bumps: the Pyth multisig PDA has bump 253", () => {
    // Squads multisig PDA seeds: ["multisig", "multisig", create_key]; create_key read from the account.
    const enc = (s: string) => new TextEncoder().encode(s);
    const createKey = decodeBase58("6V1YttSrtoLnrR8cxib1NyKTzxsn13FcyShVVarxxzMR")!;
    const pda = findProgramAddress([enc("multisig"), enc("multisig"), createKey], SQUADS_V4_PROGRAM_ID);
    expect(pda).toEqual({ address: "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW", bump: 253 });
  });

  it("knows a real wallet key is on the curve and a vault PDA is not", () => {
    expect(isOnCurve(decodeBase58("3ouXHhNH6QgyxDRLmjgCddbTqYBkPSufLiLgTp2BVy2p")!)).toBe(true);
    expect(isOnCurve(decodeBase58(VAULT_PAIRS[0][1])!)).toBe(false);
  });
});

describe("decodeSquadsMultisig", () => {
  it("matches Anchor's discriminator for Multisig, as seen on chain", () => {
    expect(Buffer.from(MULTISIG_DISCRIMINATOR).toString("hex")).toBe("e07479ba44a14fec");
  });

  it("reads 6 of 8 from the recorded Pyth multisig", () => {
    expect(decodeSquadsMultisig(accountData("account-pyth-multisig"))).toEqual({ threshold: 6, timeLock: 0, memberCount: 8, voterCount: 8 });
  });

  it("counts voters apart from members: Jito has 6 members, one without Vote", () => {
    expect(decodeSquadsMultisig(accountData("account-jito-multisig"))).toMatchObject({ threshold: 3, memberCount: 6, voterCount: 5 });
  });

  it("reads the devnet multisig as 2 of 3 voters (4 members, one initiate-only)", () => {
    expect(decodeSquadsMultisig(accountData("devnet-account-multisig"))).toMatchObject({ threshold: 2, memberCount: 4, voterCount: 3 });
  });

  it("leaves voters unknown when the member list is cut off", () => {
    const data = accountData("account-pyth-multisig").subarray(0, 120);
    expect(decodeSquadsMultisig(data)).toMatchObject({ memberCount: 8, voterCount: null });
  });

  it("returns null for other bytes", () => {
    expect(decodeSquadsMultisig(accountData("account-usdc-mint"))).toBeNull();
    expect(decodeSquadsMultisig(new Uint8Array(0))).toBeNull();
  });
});
