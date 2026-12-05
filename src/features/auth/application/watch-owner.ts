import type { EditableTreasury } from "../domain/edit-rights";

/** How a watched treasury is stored: a plain wallet has no multisig; a Squads vault carries the multisig its link was proven to. */
export type WatchOwner = { kind: "wallet"; multisigAddress: null } | { kind: "squads_vault"; multisigAddress: string };

const WALLET: WatchOwner = { kind: "wallet", multisigAddress: null };

/**
 * The kind and multisig to save when an address is watched. `link` is findVaultLink over the
 * candidates (the page's claim and the stored link) plus the known public treasuries and a trace: it
 * returns a multisig only after the vault derivation and the on-chain Squads check. So a wallet can
 * never be saved with a multisig it chose, and a stored link that no longer holds is cleared. When
 * the chain couldn't be read, the row keeps a stored link that still derives (never a page's claim).
 */
export async function watchOwner(
  link: (candidates: (string | null)[]) => Promise<string | null>,
  {
    address,
    claim,
    existing,
    vaultIndexOf,
  }: { address: string; claim: string | null; existing: Pick<EditableTreasury, "multisigAddress"> | null; vaultIndexOf: (multisig: string, vault: string) => number | null },
): Promise<WatchOwner> {
  const stored = existing?.multisigAddress && vaultIndexOf(existing.multisigAddress, address) !== null ? existing.multisigAddress : null;
  try {
    const multisig = await link([claim, stored]);
    return multisig ? { kind: "squads_vault", multisigAddress: multisig } : WALLET;
  } catch {
    return stored ? { kind: "squads_vault", multisigAddress: stored } : WALLET;
  }
}
