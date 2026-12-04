import { SOLANA_NETWORKS, type SolanaNetwork } from "./solana-account";

/** The ?network= query value of a treasury page. Anything but a known network is mainnet. */
export function parseNetwork(value: string | string[] | undefined): SolanaNetwork {
  const first = Array.isArray(value) ? value[0] : value;
  return SOLANA_NETWORKS.find((network) => network === first) ?? "mainnet";
}
