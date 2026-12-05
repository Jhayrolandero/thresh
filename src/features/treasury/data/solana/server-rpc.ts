import type { SolanaNetwork } from "../../domain/solana-account";
import { readSolanaRpcUrl } from "./solana-env";
import { createSolanaRpc, type SolanaRpc } from "./solana-rpc";

type Env = Record<string, string | undefined>;

/** Per-request ceiling so one slow RPC call cannot hang onboarding. */
export const SOLANA_RPC_TIMEOUT_MS = 8000;

/**
 * The real client for one network: URL from env (or the public endpoint),
 * platform fetch with a timeout. A caller's signal (passed per call) also
 * cancels the request. Server-only via solana-env.
 */
export function createServerSolanaRpc(network: SolanaNetwork, env: Env = process.env, options: { rateLimitRetries?: number } = {}): SolanaRpc {
  return createSolanaRpc({
    ...options,
    url: readSolanaRpcUrl(network, env),
    fetch: (url, init) => {
      const timeout = AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS);
      return fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    },
  });
}
