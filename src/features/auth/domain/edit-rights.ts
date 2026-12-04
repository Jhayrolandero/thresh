import type { WatchableKind } from "@/features/treasury/domain/watched-treasury";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** What a refused change says, in the UI and from every server action (brief). */
export const EDIT_REFUSED_LINE = "Log in with a member wallet to change this treasury.";

/** The chain could not be read to check membership: not a "no". */
export const EDIT_CHECK_FAILED_LINE = "Couldn't check your Squads membership on chain. Try again in a moment.";

/** A treasury as edit rights see it: where it is, and the Squads multisig that owns it (when it is a Squads vault). */
export type EditableTreasury = {
  address: string;
  network: SolanaNetwork;
  kind: WatchableKind;
  multisigAddress: string | null;
};

/**
 * The multisig whose members may edit a treasury: a Squads vault's owner (only when the vault really
 * derives from it, so a page cannot pair a vault with a multisig it chose), the multisig itself, or
 * null for a plain wallet. `deriveVault` is the Squads vault-0 derivation.
 */
export function editingMultisig(treasury: EditableTreasury, deriveVault: (multisig: string) => string): string | null {
  if (treasury.kind === "squads_multisig") return treasury.address;
  if (treasury.kind !== "squads_vault" || !treasury.multisigAddress) return null;
  try {
    return deriveVault(treasury.multisigAddress) === treasury.address ? treasury.multisigAddress : null;
  } catch {
    return null;
  }
}

/** A change refused because the session's wallet is not a member (or there is no session). */
export class EditRefusedError extends Error {
  constructor(message = EDIT_REFUSED_LINE) {
    super(message);
    this.name = "EditRefusedError";
  }
}
