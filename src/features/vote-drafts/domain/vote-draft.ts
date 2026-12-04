/** Proposal status variants (Squads v4 state/proposal.rs ProposalStatus). */
export const PROPOSAL_STATUSES = ["Draft", "Active", "Rejected", "Approved", "Executing", "Executed", "Cancelled"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export type ProposalState = { status: ProposalStatus; approvals: number; rejections: number };

/** A proposal still waiting for votes: a second draft for the same rule is not made while one is. */
export function isOpen(status: ProposalStatus): boolean {
  return status === "Active" || status === "Draft";
}

/** A vote Thresh drafted, as the app shows it. */
export type VoteDraft = {
  ruleId: string | null;
  multisig: string;
  transactionIndex: number;
  proposalPda: string;
  /** null for a draft found on chain whose send was never recorded. */
  signature: string | null;
  /** The transaction on Solana Explorer, or the proposal account when the signature is unknown. */
  explorerUrl: string;
  /** null: no Squads web app view of a devnet proposal was found to work (see squadsProposalUrl). */
  squadsUrl: string | null;
  /** Votes needed to pass. */
  threshold: number;
  /** Read back from chain; null when the read failed. */
  proposal: ProposalState | null;
  /** The stand-in transfer; null for a draft read back from storage (the amount is on chain). */
  transfer: { lamports: number; destination: string; basis: "share_cap" | "fixed" } | null;
  memo: string | null;
};

/** A rule as the chat sees it: id, words, status now, and the watched treasury it belongs to. */
export type ChatRule = {
  id: string;
  text: string;
  status: "broken" | "close" | "unknown" | "ok" | "off";
  now: string | null;
  treasury: { address: string; network: "mainnet" | "devnet" };
};

export type DraftOutcome =
  | { status: "drafted"; draft: VoteDraft }
  /** A draft for this rule is still open: it is returned instead of a new one. */
  | { status: "already_open"; draft: VoteDraft }
  | { status: "refused"; reason: string };

/** Devnet only (brief): every link names the devnet cluster. */
export const explorerTxUrl = (signature: string) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
export const explorerAddressUrl = (address: string) => `https://explorer.solana.com/address/${address}?cluster=devnet`;
export const draftLink = (signature: string | null, proposalPda: string) => (signature ? explorerTxUrl(signature) : explorerAddressUrl(proposalPda));

/**
 * No Squads web app link on devnet: app.squads.so/squads/<devnet multisig>/transactions
 * answers "This Squad does not exist" and devnet.squads.so redirects to
 * squads.xyz (both checked in headless Chrome, 2026-12-04). Explorer only.
 */
export const squadsProposalUrl = (): string | null => null;
