import type { WatchableKind } from "@/features/treasury/domain/watched-treasury";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** What a refused change says, in the UI and from every server action (brief). */
export const EDIT_REFUSED_LINE = "Log in with a member wallet to change this treasury.";

/** What the Rules and Alerts pages (and their tabs) say to a visitor who is not a member of the treasury's Squad. */
export const VIEW_REFUSED_LINE = "Log in with a member wallet to see this treasury's rules, alerts and history.";

/** Beside Watch for a visitor who may watch but not add the suggested rules. */
export const RULES_LOCKED_LINE = "Anyone can watch. Log in with a member wallet to add rules.";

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
 * The multisig a treasury is stored as belonging to, when the link holds by derivation: the multisig
 * itself, or a Squads vault whose address is one of that multisig's vault PDAs (vaultIndexOf), so a
 * page cannot pair a vault with a multisig it chose. Null otherwise (a plain wallet, or a bad link).
 * The multisig must still be shown to be a real Squads account on chain before it grants anything.
 */
export function storedMultisig(treasury: EditableTreasury, vaultIndexOf: (multisig: string, vault: string) => number | null): string | null {
  if (treasury.kind === "squads_multisig") return treasury.address;
  if (!treasury.multisigAddress) return null;
  return vaultIndexOf(treasury.multisigAddress, treasury.address) === null ? null : treasury.multisigAddress;
}

/** Rows found at an address that really belong there: the address itself, or a vault whose stored multisig is it and derives. */
export function rowsAt<T extends EditableTreasury>(address: string, rows: readonly T[], vaultIndexOf: (multisig: string, vault: string) => number | null): T[] {
  return rows.filter((row) => row.address === address || (row.multisigAddress === address && vaultIndexOf(address, row.address) !== null));
}

/** A change refused because the session's wallet is not a member (or there is no session). */
export class EditRefusedError extends Error {
  constructor(message = EDIT_REFUSED_LINE) {
    super(message);
    this.name = "EditRefusedError";
  }
}
