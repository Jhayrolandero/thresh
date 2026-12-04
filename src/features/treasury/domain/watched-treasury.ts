import type { SolanaNetwork } from "./solana-account";

/** What a watched address is: the onboarding kinds a user can watch (a wallet, or a Squads vault or multisig). */
export const WATCHABLE_KINDS = ["wallet", "squads_vault", "squads_multisig"] as const;
export type WatchableKind = (typeof WATCHABLE_KINDS)[number];

/** A treasury the user watches. Unique per (address, network). */
export type WatchedTreasury = {
  id: string;
  /** The watched address: a wallet or a Squads vault. */
  address: string;
  network: SolanaNetwork;
  kind: WatchableKind;
  /** The Squads multisig that owns the vault, when there is one. */
  multisigAddress: string | null;
  label: string | null;
  createdAt: Date;
};

/** What the caller supplies to watch a treasury; the id and time are ours. */
export type WatchInput = {
  address: string;
  network: SolanaNetwork;
  kind: WatchableKind;
  multisigAddress?: string | null;
  label?: string | null;
};
