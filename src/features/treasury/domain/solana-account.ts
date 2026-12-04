/** Where an account lives. Each treasury keeps its network (user decision, 2026-12-04). */
export const SOLANA_NETWORKS = ["mainnet", "devnet"] as const;
export type SolanaNetwork = (typeof SOLANA_NETWORKS)[number];

/**
 * What an on-chain account turned out to be, from its owner, executable flag
 * and data. Decided by the checks, never by a model.
 */
export const ACCOUNT_KINDS = [
  "wallet",
  "squads_multisig",
  "token_mint",
  "program",
  "other_account",
  "empty_account",
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export type SquadsMultisigInfo = {
  /** Approvals needed; counted among voters. */
  threshold: number;
  memberCount: number;
  /** Members with the Vote permission; null when the member list ran past the bytes we read. */
  voterCount: number | null;
  /** The multisig's default vault (index 0): where a Squads treasury keeps its money. */
  vaultAddress: string;
  vaultIndex: number;
};

export type AccountInspection = {
  address: string;
  network: SolanaNetwork;
  kind: AccountKind;
  /** Owner program id; null when the account does not exist. */
  owner: string | null;
  executable: boolean;
  lamports: number;
  dataLength: number;
  multisig?: SquadsMultisigInfo;
};

/**
 * Squads activity of a system-owned address, read from its recent
 * transactions. "vault": a Squads transaction lists the address as a
 * non-signer and one of its accounts derives (v4 vault seeds) to it.
 * "member": the address signed Squads transactions (a member or proposer,
 * not a vault). "none": every recent transaction was read and none was a
 * Squads one. "unknown": some (or all) could not be read, so no claim either
 * way; transactionsRead says how many were.
 */
export type SquadsActivity = {
  address: string;
  network: SolanaNetwork;
  verdict: "vault" | "member" | "none" | "unknown";
  /** Signatures read, and how many of their transactions we could fetch. */
  signaturesChecked: number;
  transactionsRead: number;
  squadsTransactions: number;
  vaultOf?: { multisig: string; vaultIndex: number };
};
