import "server-only";

import type { SolanaNetwork } from "../../domain/solana-account";

export const SOLANA_RPC_URL_VARS: Record<SolanaNetwork, string> = {
  mainnet: "SOLANA_RPC_URL",
  devnet: "SOLANA_DEVNET_RPC_URL",
};

/** Public endpoints. Both rate-limit hard (mainnet: about 10 getTransaction calls per few seconds, seen 2026-12-04). */
export const DEFAULT_SOLANA_RPC_URLS: Record<SolanaNetwork, string> = {
  mainnet: "https://api.mainnet-beta.solana.com",
  devnet: "https://api.devnet.solana.com",
};

type Env = Record<string, string | undefined>;

/** The RPC URL can carry a provider key: never log or show it. Read at use time so dotenv can load first. */
export function readSolanaRpcUrl(network: SolanaNetwork, env: Env = process.env): string {
  return env[SOLANA_RPC_URL_VARS[network]]?.trim() || DEFAULT_SOLANA_RPC_URLS[network];
}
