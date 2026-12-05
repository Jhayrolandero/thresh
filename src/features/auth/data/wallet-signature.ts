import { createPublicKey, verify } from "node:crypto";

import { decodeBase58 } from "@/features/treasury/domain/base58";

/** DER header of an Ed25519 SubjectPublicKeyInfo; the 32 key bytes follow (RFC 8410). */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * True when `signature` is the ed25519 signature of `message` (UTF-8) by the Solana address
 * `address` (its public key). Anything malformed is false, never an exception.
 */
export function verifyWalletSignature(address: string, message: string, signature: Uint8Array): boolean {
  const key = decodeBase58(address);
  if (key?.length !== 32 || signature.length !== 64) return false;
  try {
    const publicKey = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(key)]), format: "der", type: "spki" });
    return verify(null, Buffer.from(message, "utf8"), publicKey, Buffer.from(signature));
  } catch {
    return false;
  }
}
