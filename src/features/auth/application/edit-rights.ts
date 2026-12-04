import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { editingMultisig, type EditableTreasury } from "../domain/edit-rights";

/** Membership is read on chain at the time of a change and kept this long (brief: 5 minutes). */
export const MEMBERSHIP_TTL_MS = 5 * 60_000;

export type EditRightsDeps = {
  /** The member keys of a Squads multisig on a network, or null when there is no such multisig. Throws when the chain can't be read. */
  readMembers(network: SolanaNetwork, multisig: string): Promise<string[] | null>;
  /** Squads vault 0 of a multisig. */
  deriveVault(multisig: string): string;
  now(): number;
  ttlMs?: number;
};

export type EditRights = {
  /**
   * Whether this wallet may change this treasury: a member of its Squads multisig (on chain), or
   * for a plain wallet, the wallet itself. No wallet: never. Throws when the chain can't be read.
   */
  canEdit(wallet: string | null, treasury: EditableTreasury): Promise<boolean>;
};

/**
 * Edit rights with a per-instance cache of member lists. Only successful reads are kept, so a
 * failed read never locks a member out for five minutes.
 */
export function createEditRights(deps: EditRightsDeps): EditRights {
  const ttl = deps.ttlMs ?? MEMBERSHIP_TTL_MS;
  const cache = new Map<string, { members: ReadonlySet<string> | null; until: number }>();
  const inflight = new Map<string, Promise<ReadonlySet<string> | null>>();

  async function membersOf(network: SolanaNetwork, multisig: string): Promise<ReadonlySet<string> | null> {
    const key = `${network}:${multisig}`;
    const hit = cache.get(key);
    if (hit && hit.until > deps.now()) return hit.members;
    const running = inflight.get(key);
    if (running) return running;
    const load = deps
      .readMembers(network, multisig)
      .then((keys) => {
        const members = keys ? new Set(keys) : null;
        cache.set(key, { members, until: deps.now() + ttl });
        return members;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, load);
    return load;
  }

  return {
    async canEdit(wallet, treasury) {
      if (!wallet) return false;
      if (treasury.kind === "wallet") return wallet === treasury.address;
      const multisig = editingMultisig(treasury, deps.deriveVault);
      if (!multisig) return false;
      const members = await membersOf(treasury.network, multisig);
      return members?.has(wallet) ?? false;
    },
  };
}
