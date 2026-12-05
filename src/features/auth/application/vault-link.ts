import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

export type VaultLinkDeps = {
  /** Which of the multisig's vaults the address is (derivation), or null. */
  vaultIndexOf(multisig: string, vault: string): number | null;
  /** Is this a real Squads v4 multisig on chain (owned by the program, decodes in full)? Throws when it can't be read. */
  isSquad(network: SolanaNetwork, multisig: string): Promise<boolean>;
  /** A multisig the vault's own transactions point to, or null. Throws when they can't be read. */
  trace(network: SolanaNetwork, address: string): Promise<string | null>;
};

/**
 * The one check behind every vault-to-multisig link (saving a watch, edit rights): a candidate is
 * accepted only when the address is one of its vault PDAs and it is a real Squads multisig on chain.
 * Candidates come from the page, the stored row or the known public treasuries; when none holds and
 * trace is on, the vault's recent Squads transactions are asked for one, which passes the same check.
 * Returns the multisig, or null when nothing links the address. Throws only when a chain read failed
 * and nothing was found, so a caller never takes "couldn't read" for "not linked".
 */
export async function findVaultLink(
  deps: VaultLinkDeps,
  { network, address, candidates, trace }: { network: SolanaNetwork; address: string; candidates: readonly (string | null | undefined)[]; trace: boolean },
): Promise<string | null> {
  let readFailed = false;
  const accept = async (multisig: string | null | undefined): Promise<boolean> => {
    if (!multisig || multisig === address || deps.vaultIndexOf(multisig, address) === null) return false;
    try {
      return await deps.isSquad(network, multisig);
    } catch {
      readFailed = true;
      return false;
    }
  };
  for (const candidate of new Set(candidates)) if (await accept(candidate)) return candidate as string;
  if (trace) {
    let traced: string | null = null;
    try {
      traced = await deps.trace(network, address);
    } catch {
      readFailed = true;
    }
    if (await accept(traced)) return traced;
  }
  if (readFailed) throw new Error("the chain could not be read to link this vault");
  return null;
}
