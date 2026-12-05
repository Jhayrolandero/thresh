import type { EditableTreasury } from "../domain/edit-rights";
import type { EditOptions, EditRights } from "./edit-rights";
import type { WatchOwner } from "./watch-owner";

export type EditAccessDeps = {
  canEdit: EditRights["canEdit"];
  /** The link as Start watching decides it: only a multisig that derives and is a real Squad on chain (see watchOwner). */
  verifiedOwner(treasury: EditableTreasury): Promise<WatchOwner>;
  /** Stores the verified multisig on the treasury's row. Only ever called for a row that exists. */
  saveLink(treasury: EditableTreasury, multisig: string): Promise<void>;
};

export type EditAccess = { canEdit: boolean; checkFailed: boolean };

/**
 * Whether this wallet may change the treasury, and whether the chain could not be read (then the
 * page says so instead of telling a member to log in with a member wallet). A check that traces a
 * vault stored as a plain wallet may find the Squad it belongs to: that link, verified on chain, is
 * saved on the row, so the sidebar (which never traces, to spare the RPC) lists the vault from then
 * on. Never throws.
 */
export async function checkEditAccess(deps: EditAccessDeps, wallet: string | null, treasury: EditableTreasury, options?: EditOptions): Promise<EditAccess> {
  if (!wallet) return { canEdit: false, checkFailed: false };
  let canEdit: boolean;
  try {
    canEdit = await deps.canEdit(wallet, treasury, options);
  } catch {
    return { canEdit: false, checkFailed: true };
  }
  if (options?.trace !== false) await rememberLink(deps, wallet, treasury);
  return { canEdit, checkFailed: false };
}

/** Saves the verified multisig of a vault stored as a plain wallet. A failed read or save leaves the row as it was. */
async function rememberLink(deps: EditAccessDeps, wallet: string, treasury: EditableTreasury): Promise<void> {
  if (treasury.kind !== "wallet" || treasury.address === wallet) return;
  try {
    const owner = await deps.verifiedOwner(treasury);
    if (owner.kind === "squads_vault") await deps.saveLink(treasury, owner.multisigAddress);
  } catch {
    // The next traced check tries again.
  }
}
