import "server-only";

import { PublicKey } from "@solana/web3.js";

import { SOLANA_NETWORKS, type SolanaNetwork } from "@/features/treasury/domain/solana-account";

type Env = Record<string, string | undefined>;

/** Thresh's own key per network. It creates no proposal (a member does); it is only Thresh's identity, so its wallet is known as Thresh's. */
export const PROPOSER_SECRET_VARS: Record<SolanaNetwork, string> = {
  devnet: "THRESH_PROPOSER_SECRET",
  mainnet: "THRESH_MAINNET_PROPOSER_SECRET",
};

/**
 * The proposer's 64-byte secret key for a network, as a JSON byte array
 * (THRESH_PROPOSER_SECRET on devnet, THRESH_MAINNET_PROPOSER_SECRET on
 * mainnet). This is the only module that reads them (Thresh's wallet
 * addresses come from here too, see readProposerAddresses). Never log them, never
 * put them in an error message (the errors here name the variable, not the value).
 */
export function readProposerSecret(network: SolanaNetwork = "devnet", env: Env = process.env): Uint8Array | null {
  const name = PROPOSER_SECRET_VARS[network];
  const raw = env[name]?.trim();
  if (!raw) return null;
  let bytes: unknown;
  try {
    bytes = JSON.parse(raw);
  } catch {
    throw new Error(`${name} is not a JSON byte array`);
  }
  if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) {
    throw new Error(`${name} must be a JSON array of 64 bytes`);
  }
  return Uint8Array.from(bytes as number[]);
}

/**
 * The public addresses of Thresh's proposer keys on every network, derived
 * from the same secrets. A missing or malformed secret is skipped, never
 * reported: no secret, and no error about one, leaves this function.
 */
export function readProposerAddresses(env: Env = process.env): Set<string> {
  const addresses = new Set<string>();
  for (const network of SOLANA_NETWORKS) {
    const address = readProposerAddress(network, env);
    if (address) addresses.add(address);
  }
  return addresses;
}

/** The public address of one network's proposer key; null when the secret is missing or malformed (no error leaves, as above). */
export function readProposerAddress(network: SolanaNetwork, env: Env = process.env): string | null {
  try {
    const secret = readProposerSecret(network, env);
    return secret ? new PublicKey(secret.slice(32)).toBase58() : null;
  } catch {
    return null;
  }
}
