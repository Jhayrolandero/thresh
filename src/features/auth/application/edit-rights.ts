import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { storedMultisig, type EditableTreasury } from "../domain/edit-rights";
import { findVaultLink, type VaultLinkDeps } from "./vault-link";

/** Membership is read on chain at the time of a change and kept this long (brief: 5 minutes). */
export const MEMBERSHIP_TTL_MS = 5 * 60_000;

export type EditRightsDeps = {
  /** The member keys of a Squads multisig on a network (read whole), or null when it is not a Squads multisig. Throws when the chain can't be read. */
  readMembers(network: SolanaNetwork, multisig: string): Promise<string[] | null>;
  /** Which of the multisig's vaults the address is (derivation, no chain read), or null. */
  vaultIndexOf(multisig: string, vault: string): number | null;
  /** The multisig of a known public treasury's vault, or null. */
  knownMultisig(address: string): string | null;
  /**
   * The multisig a vault belongs to, from its recent Squads transactions (the dashboard's check), or
   * null when none shows it. Throws when the transactions can't be read.
   */
  traceVault(network: SolanaNetwork, address: string): Promise<string | null>;
  now(): number;
  ttlMs?: number;
};

export type EditOptions = {
  /** Trace a vault with no stored link through its transactions (several RPC calls). Off for lists of treasuries. Default on. */
  trace?: boolean;
};

export type EditRights = {
  /**
   * Whether this wallet may change this treasury: for a plain wallet, the wallet itself; for a Squads
   * vault or multisig, a member of the multisig on chain. A vault watched as a plain wallet is traced
   * back to its multisig (stored link, known public treasury, then its transactions), so that Squad's
   * members may edit it. No wallet: never. Throws when the chain can't be read.
   */
  canEdit(wallet: string | null, treasury: EditableTreasury, options?: EditOptions): Promise<boolean>;
  /** The verified multisig of a treasury about to be watched, from the candidates or a trace; see findVaultLink. */
  linkOf(network: SolanaNetwork, address: string, candidates: readonly (string | null | undefined)[], options?: EditOptions): Promise<string | null>;
};

/**
 * Edit rights with per-instance caches (member lists and traces). Only successful reads are kept, so
 * a failed read never locks a member out for five minutes.
 */
export function createEditRights(deps: EditRightsDeps): EditRights {
  const ttl = deps.ttlMs ?? MEMBERSHIP_TTL_MS;
  const members = cached((key: string) => {
    const [network, multisig] = key.split(":") as [SolanaNetwork, string];
    return deps.readMembers(network, multisig).then((keys) => (keys ? new Set(keys) : null));
  });
  const traces = cached((key: string) => {
    const [network, address] = key.split(":") as [SolanaNetwork, string];
    return deps.traceVault(network, address);
  });

  function cached<T>(load: (key: string) => Promise<T>): (key: string) => Promise<T> {
    const hits = new Map<string, { value: T; until: number }>();
    const inflight = new Map<string, Promise<T>>();
    return (key) => {
      const hit = hits.get(key);
      if (hit && hit.until > deps.now()) return Promise.resolve(hit.value);
      const running = inflight.get(key);
      if (running) return running;
      const next = load(key)
        .then((value) => {
          hits.set(key, { value, until: deps.now() + ttl });
          return value;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, next);
      return next;
    };
  }

  const linkDeps: VaultLinkDeps = {
    vaultIndexOf: deps.vaultIndexOf,
    isSquad: async (network, multisig) => (await members(`${network}:${multisig}`)) !== null,
    trace: (network, address) => traces(`${network}:${address}`),
  };

  const linkOf: EditRights["linkOf"] = (network, address, candidates, options = {}) =>
    findVaultLink(linkDeps, { network, address, candidates: [...candidates, deps.knownMultisig(address)], trace: options.trace ?? true });

  return {
    linkOf,
    async canEdit(wallet, treasury, options = {}) {
      if (!wallet) return false;
      if (treasury.kind === "wallet" && wallet === treasury.address) return true;
      const multisig =
        treasury.kind === "squads_multisig"
          ? treasury.address
          : await linkOf(treasury.network, treasury.address, [storedMultisig(treasury, deps.vaultIndexOf)], options);
      if (!multisig) return false;
      return (await members(`${treasury.network}:${multisig}`))?.has(wallet) ?? false;
    },
  };
}
