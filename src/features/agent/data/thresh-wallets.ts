import "server-only";

import { PublicKey } from "@solana/web3.js";

type Env = Record<string, string | undefined>;

/** Thresh's proposer keys, one per network (see vote-drafts for what they sign). Only the public half leaves this module. */
const PROPOSER_SECRET_VARS = ["THRESH_PROPOSER_SECRET", "THRESH_MAINNET_PROPOSER_SECRET"] as const;

/**
 * The public addresses of Thresh's own wallets, derived on the server from the proposer secrets
 * (JSON arrays of 64 bytes; the last 32 are the public key). A missing or malformed secret is
 * skipped, never reported: nothing here may put a secret in a message. The secrets are not
 * returned, logged or sent anywhere.
 */
export function readThreshWalletAddresses(env: Env = process.env): Set<string> {
  const addresses = new Set<string>();
  for (const name of PROPOSER_SECRET_VARS) {
    const raw = env[name]?.trim();
    if (!raw) continue;
    try {
      const bytes: unknown = JSON.parse(raw);
      if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) continue;
      addresses.add(new PublicKey(Uint8Array.from(bytes as number[]).slice(32)).toBase58());
    } catch {
      continue;
    }
  }
  return addresses;
}
