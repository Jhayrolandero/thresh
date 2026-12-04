import type { SolanaNetwork } from "../../domain/solana-account";
import { readSolanaRpcUrl } from "./solana-env";
import { createSolanaRpc, type SolanaRpc } from "./solana-rpc";

type Env = Record<string, string | undefined>;

/** Per-request ceiling so one slow RPC call cannot hang onboarding. */
export const SOLANA_RPC_TIMEOUT_MS = 8000;

/** The real client for one network: URL from env (or the public endpoint), platform fetch with a timeout. Server-only via solana-env. */
export function createServerSolanaRpc(network: SolanaNetwork, env: Env = process.env): SolanaRpc {
  return createSolanaRpc({
    url: readSolanaRpcUrl(network, env),
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) }),
  });
}
