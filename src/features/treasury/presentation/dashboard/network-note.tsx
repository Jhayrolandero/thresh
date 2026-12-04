import type { ReactNode } from "react";

import type { SolanaNetwork } from "../../domain/solana-account";
import { Pill } from "./tile-header";

/** Devnet coins have no price of their own: say so wherever a value shows. */
export function valuationNote(network: SolanaNetwork): ReactNode {
  return network === "devnet" ? <Pill accent>devnet, valued at mainnet prices</Pill> : null;
}
