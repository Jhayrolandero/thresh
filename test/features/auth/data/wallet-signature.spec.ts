import { generateKeyPairSync, sign } from "node:crypto";

import { describe, expect, it } from "vitest";

import { verifyWalletSignature } from "@/features/auth/data/wallet-signature";
import { encodeBase58 } from "@/features/treasury/domain/base58";

/** A fresh ed25519 key and its Solana address (the raw 32-byte public key, base58). */
function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return { address: encodeBase58(new Uint8Array(raw)), signs: (message: string) => new Uint8Array(sign(null, Buffer.from(message, "utf8"), privateKey)) };
}

describe("verifyWalletSignature", () => {
  const message = "Log in to Thresh: abc 2026-12-04T12:00:00.000Z localhost:4100";

  it("accepts the address's own signature of the message", () => {
    const w = wallet();
    expect(verifyWalletSignature(w.address, message, w.signs(message))).toBe(true);
  });

  it("refuses another message, another key, and malformed input", () => {
    const w = wallet();
    const other = wallet();
    expect(verifyWalletSignature(w.address, `${message} `, w.signs(message))).toBe(false);
    expect(verifyWalletSignature(other.address, message, w.signs(message))).toBe(false);
    expect(verifyWalletSignature(w.address, message, new Uint8Array(63))).toBe(false);
    expect(verifyWalletSignature("not-an-address", message, w.signs(message))).toBe(false);
  });
});
