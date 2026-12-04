import "server-only";

import { readProposerAddresses } from "@/features/vote-drafts/data/draft-env";

type Env = Record<string, string | undefined>;

/**
 * The public addresses of Thresh's own wallets: the proposer keys, read by the
 * one module that reads them (vote-drafts/data/draft-env.ts). Only the public
 * halves reach the agent; a missing or malformed secret is skipped.
 */
export function readThreshWalletAddresses(env: Env = process.env): Set<string> {
  return readProposerAddresses(env);
}
