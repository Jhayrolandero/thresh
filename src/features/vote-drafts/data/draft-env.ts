import "server-only";

import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

type Env = Record<string, string | undefined>;

/** The spike's recipient on devnet: where a stand-in transfer goes when SQUADS_DRAFT_DESTINATION is empty. */
export const DEFAULT_DRAFT_DESTINATION = "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx";

/**
 * THRESH_PROPOSER_SECRET: the proposer's 64-byte secret key as a JSON byte
 * array. This is the only module that reads it. Never log it, never put it
 * in an error message (the errors here name the variable, not the value).
 */
export function readProposerSecret(env: Env = process.env): Uint8Array | null {
  const raw = env.THRESH_PROPOSER_SECRET?.trim();
  if (!raw) return null;
  let bytes: unknown;
  try {
    bytes = JSON.parse(raw);
  } catch {
    throw new Error("THRESH_PROPOSER_SECRET is not a JSON byte array");
  }
  if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) {
    throw new Error("THRESH_PROPOSER_SECRET must be a JSON array of 64 bytes");
  }
  return Uint8Array.from(bytes as number[]);
}

/** DEMO_SQUADS_MULTISIG: the devnet demo multisig the draft-check drafts on. */
export function readDemoMultisig(env: Env = process.env): string | null {
  const value = env.DEMO_SQUADS_MULTISIG?.trim();
  return value && isSolanaAddress(value) ? value : null;
}

/** SQUADS_DRAFT_DESTINATION: where the stand-in transfer goes. */
export function readDraftDestination(env: Env = process.env): string {
  const value = env.SQUADS_DRAFT_DESTINATION?.trim();
  if (!value) return DEFAULT_DRAFT_DESTINATION;
  if (!isSolanaAddress(value)) throw new Error("SQUADS_DRAFT_DESTINATION is not a Solana address");
  return value;
}
