import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readThreshWalletAddresses } from "@/features/agent/data/thresh-wallets";

const secretOf = (pair: Keypair) => JSON.stringify([...pair.secretKey]);

describe("readThreshWalletAddresses", () => {
  it("derives the public address of each proposer secret, and only that", () => {
    const devnet = Keypair.generate();
    const mainnet = Keypair.generate();
    const found = readThreshWalletAddresses({ THRESH_PROPOSER_SECRET: secretOf(devnet), THRESH_MAINNET_PROPOSER_SECRET: secretOf(mainnet) });
    expect([...found].sort()).toEqual([devnet.publicKey.toBase58(), mainnet.publicKey.toBase58()].sort());
  });

  it("skips a missing or malformed secret without throwing or naming it", () => {
    const ok = Keypair.generate();
    expect([...readThreshWalletAddresses({})]).toEqual([]);
    expect([...readThreshWalletAddresses({ THRESH_PROPOSER_SECRET: "not json", THRESH_MAINNET_PROPOSER_SECRET: "[1,2,3]" })]).toEqual([]);
    expect([...readThreshWalletAddresses({ THRESH_PROPOSER_SECRET: "[]", THRESH_MAINNET_PROPOSER_SECRET: secretOf(ok) })]).toEqual([ok.publicKey.toBase58()]);
  });
});
