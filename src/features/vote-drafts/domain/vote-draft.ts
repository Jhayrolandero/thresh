import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { VoteSuggestion } from "./vote-suggestion";

/** Proposal status variants (Squads v4 state/proposal.rs ProposalStatus). */
export const PROPOSAL_STATUSES = ["Draft", "Active", "Rejected", "Approved", "Executing", "Executed", "Cancelled"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export type ProposalState = { status: ProposalStatus; approvals: number; rejections: number };

/**
 * A proposal not yet settled: waiting for votes (Draft, Active), or approved
 * but not executed yet (Approved, Executing). No second draft is made for the
 * same rule while one is: two approved swaps could both execute and oversell.
 */
export function isOpen(status: ProposalStatus): boolean {
  return status === "Draft" || status === "Active" || status === "Approved" || status === "Executing";
}

/**
 * Whether the vote page offers "Make a fresh one": the rule's latest proposal was cancelled or rejected (it can't
 * run any more), nothing newer was drafted for the rule, the draft belongs to a rule, and the network is mainnet
 * (drafting is mainnet only). It makes a suggestion a member creates; it refuses a rule that isn't broken any more.
 */
export function offersRedraft(input: { status: ProposalStatus | null; ruleId: string | null; isLatestForRule: boolean; network: SolanaNetwork }): boolean {
  return input.network === "mainnet" && (input.status === "Cancelled" || input.status === "Rejected") && input.ruleId !== null && input.isLatestForRule;
}

/** A vote Thresh drafted, as the app shows it. */
export type VoteDraft = {
  /** The stored draft's id (its vote page and Telegram buttons use it); absent where a draft has no row. */
  draftId?: string;
  ruleId: string | null;
  /** Where the vote lives: devnet votes are a stand-in transfer, mainnet votes a swap inside the vault (or memo-only). */
  network: SolanaNetwork;
  multisig: string;
  transactionIndex: number;
  proposalPda: string;
  /** null for a draft found on chain whose send was never recorded. */
  signature: string | null;
  /** The transaction on Solana Explorer, or the proposal account when the signature is unknown. */
  explorerUrl: string;
  /** The Squad in the Squads web app (mainnet); null on devnet, where the web app has no view (see squadsUrl). */
  squadsUrl: string | null;
  /** Votes needed to pass. */
  threshold: number;
  /** Members with Vote permission: one bar each on the card. */
  voters: number;
  /** Read back from chain; null when the read failed. */
  proposal: ProposalState | null;
  /** The stand-in transfer (devnet); null for a draft read back from storage (the amount is on chain) and on mainnet. */
  transfer: { lamports: number; destination: string; basis: "share_cap" | "fixed" } | null;
  /** The swap inside the vault (mainnet), as quoted when it was drafted; null otherwise and for a draft read back from storage. */
  swap: SwapSummary | null;
  /** Mainnet only: what the vault transaction does, "swap" or "memo" (memo-only); null on devnet or when unknown. */
  action: "swap" | "memo" | null;
  /** The reason (and on mainnet, what the vote does), as written on chain; null when it could not be read. */
  memo: string | null;
};

/** A Jupiter swap inside the vault, as quoted (the quote goes stale: Squads executes at the route's slippage limit). */
export type SwapSummary = {
  /** "0.009 SOL". */
  sell: string;
  /** "0.5987 USDC", the quoted output. */
  receive: string;
  /** "0.5927 USDC", the least the route accepts (slippage limit). */
  minimumReceive: string;
  /** Unix milliseconds. */
  quotedAt: number;
  slippageBps: number;
  priceImpactPct: number;
  /** The 90% ceiling cut the amount down. */
  capped: boolean;
  /** "direct": one create transaction; "buffer": the message went through a Squads transaction buffer. */
  sizing: "direct" | "buffer";
  /** The rule's reading once executed (percent), at the quoted output and at the slippage limit; null when not projected (a rule's own action, or no USD value). */
  projected: { quoted: number; minimum: number } | null;
};

/** A rule as the chat sees it: id, words, status now, and the watched treasury it belongs to. */
export type ChatRule = {
  id: string;
  text: string;
  status: "broken" | "close" | "unknown" | "ok" | "off";
  now: string | null;
  treasury: { address: string; network: "mainnet" | "devnet" };
};

/** A suggestion instead of a vote (nothing on chain): new, or the rule's open one returned unchanged ("already_open"). */
export type SuggestionOutcome = { status: "suggested" | "already_open"; suggestion: VoteSuggestion };

/** Drafting never creates a proposal on chain (a member does): a new vote is a suggestion; an open one is returned instead. */
export type DraftOutcome =
  /** A proposal a member created for this rule is still open: it is returned instead of a suggestion. */
  | { status: "already_open"; draft: VoteDraft }
  | SuggestionOutcome
  | { status: "refused"; reason: string };

/** Whether an outcome is a suggestion (new or already open) rather than a vote on chain. */
export const isSuggestion = (outcome: DraftOutcome): outcome is SuggestionOutcome => "suggestion" in outcome;

/** Every link names its cluster: mainnet is Explorer's default, devnet carries ?cluster=devnet. */
const cluster = (network: SolanaNetwork) => (network === "devnet" ? "?cluster=devnet" : "");
export const explorerTxUrl = (signature: string, network: SolanaNetwork) => `https://explorer.solana.com/tx/${signature}${cluster(network)}`;
export const explorerAddressUrl = (address: string, network: SolanaNetwork) => `https://explorer.solana.com/address/${address}${cluster(network)}`;
export const draftLink = (signature: string | null, proposalPda: string, network: SolanaNetwork) =>
  signature ? explorerTxUrl(signature, network) : explorerAddressUrl(proposalPda, network);

/**
 * The Squad in the Squads web app. Mainnet: app.squads.so/squads/<vault>/transactions
 * shows the Squad and its vault transactions (the multisig address there answers
 * "This Squad does not exist"; both checked in headless Chrome, 2026-12-04).
 * Devnet: no view (app.squads.so does not know devnet Squads and devnet.squads.so
 * redirects to squads.xyz, checked 2026-12-04), so Explorer only.
 */
export const squadsProposalUrl = (network: SolanaNetwork, vault: string | null): string | null =>
  network === "mainnet" && vault ? `https://app.squads.so/squads/${vault}/transactions` : null;

/**
 * The vote page of a drafted vote (members approve, reject or execute it there). Devnet pages
 * carry ?network=devnet like every treasury tab; the draft id alone decides the vote.
 */
export const votePagePath = (address: string, network: SolanaNetwork, draftId: string) =>
  `/t/${address}/votes/${draftId}${network === "mainnet" ? "" : `?network=${network}`}`;

/** A suggestion's page with the Create proposal modal opening straight away (`?create=1`): where "Make a fresh one" sends the member. */
export const CREATE_PARAM = "create";
export const withCreateOpen = (path: string) => `${path}${path.includes("?") ? "&" : "?"}${CREATE_PARAM}=1`;

/** What every mainnet vote says, on its card and its alert (brief, 2026-12-04). */
export const MAINNET_VOTE_WARNING = "mainnet · approving trades real funds inside the vault";
/** The quote goes stale (brief, 2026-12-04). */
export const STALE_QUOTE_LINE = "price may have moved; Squads executes at the route's slippage limit";
