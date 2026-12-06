import { SOLANA_NETWORKS, type SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { EditableTreasury } from "../domain/edit-rights";

/** Per network: is the logged-in wallet a member of the treasury there? */
export type MemberNetworks = Partial<Record<SolanaNetwork, boolean>>;

/**
 * Which networks of an address this wallet is a member of (the same check as edit rights, see
 * canEditWatched). A network with no stored row is read as a plain wallet, so only the address itself
 * is a member there. Nobody logged in: no network, and no check runs.
 */
export async function memberNetworks(
  wallet: string | null,
  address: string,
  rows: readonly EditableTreasury[],
  canEdit: (wallet: string, treasury: EditableTreasury) => Promise<boolean>,
): Promise<MemberNetworks> {
  if (!wallet) return {};
  const entries = await Promise.all(
    SOLANA_NETWORKS.map(async (network) => {
      const row = rows.find((r) => r.network === network) ?? { address, network, kind: "wallet" as const, multisigAddress: null };
      return [network, await canEdit(wallet, row)] as const;
    }),
  );
  return Object.fromEntries(entries);
}
