import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { formatSol } from "./draft-size";
import { canInitiate } from "./proposer-permission";
import { quoteTime, tokenText } from "./swap-plan";
import { MAINNET_VOTE_WARNING, votePagePath } from "./vote-draft";
import type { ActionRight, VoteMember } from "./vote-rights";

/**
 * Level 1 (brief, 2026-12-06): where Thresh would draft a vote but can't create it on chain itself, it saves a
 * suggestion (nothing on chain) and a squad member with Propose permission creates the real Squads proposal with
 * their own wallet. These are the refusals that turn into a suggestion (mainnet only): Thresh's key is not a member,
 * or a member without Propose; this server has no proposer key for the network; Thresh's key is under the mainnet
 * minimum balance. A key that can vote or execute stays a refusal.
 */
export const SUGGESTABLE_REFUSALS = ["not_member", "no_propose", "no_key", "low_balance"] as const;
export type SuggestableRefusal = (typeof SUGGESTABLE_REFUSALS)[number];
/** Every reason Thresh may not draft, as a code: the suggestable ones, a key that can vote or execute, and the rest (not a Squads, not vault 0, no multisig). */
export type DraftRefusalCode = SuggestableRefusal | "can_vote" | "other";

/** Whether a refusal on this network becomes a suggestion. Devnet stays refused (a suggestion needs a Jupiter swap). Pure. */
export function suggestsInstead(code: DraftRefusalCode, network: SolanaNetwork): boolean {
  return network === "mainnet" && (SUGGESTABLE_REFUSALS as readonly string[]).includes(code);
}

/** One side of the suggested swap; the raw amount is a decimal string (stored as JSON, which has no bigint). */
export type SuggestedToken = { mint: string; symbol: string; decimals: number; amountRaw: string };

/**
 * What a suggestion stores (brief, 2026-12-06): what the rule needs to build the swap again when a member creates
 * it. No transaction index and nothing on chain. `buy.amountRaw` is the quoted output when it was suggested.
 */
export type SuggestionDetails = {
  ruleText: string;
  /** The reading that broke the rule ("SOL 55%"). */
  now: string;
  sell: SuggestedToken;
  buy: SuggestedToken;
  /** The memo the vote would carry, as quoted then. */
  memo: string;
  /** Unix milliseconds of the Jupiter quote. */
  quotedAt: number;
};

/** A suggestion as the app shows it. Plain data: it crosses to the browser. */
export type VoteSuggestion = {
  suggestionId: string;
  ruleId: string;
  network: SolanaNetwork;
  multisig: string;
  /** The watched treasury (vault 0). */
  vault: string;
  /** "0.01 SOL". */
  sell: string;
  /** "1.37 USDC", the quoted output when it was suggested. */
  receive: string;
  quotedAt: number;
  memo: string;
  /** The suggestion's page in the app (the vote page path, by its id). */
  path: string;
  /** The rule's own words, and the reading that broke it ("SOL 77.9%"), as stored when it was suggested. */
  ruleText: string;
  now: string;
};

/** The card's heading until a member creates it (brief, 2026-12-06: not "Squads proposal"), and its status pill. */
export const SUGGESTS_HEADING = "Thresh suggests";
export const SUGGESTED_PILL = "Suggested";
/** At create, a stale index fails cleanly with this, and the panel builds the transaction again (brief, 2026-12-06). */
export const STALE_INDEX_LINE = "Someone created another proposal first. Review again.";
export const SUGGESTION_CLOSED_LINE = "This suggestion closed: its rule read not broken any more before anyone created it.";
export const CREATE_LOGGED_OUT_LINE = "Log in with a member wallet to create this proposal";
export const CREATE_NOT_MEMBER_LINE = "This wallet isn't a member of this Squad, so it can't create this proposal.";
export const CREATE_NO_PROPOSE_LINE = "This wallet is a member without Propose permission, so it can't create this proposal.";

export function toVoteSuggestion(row: { id: string; ruleId: string; multisig: string; suggestion: SuggestionDetails }, treasury: { address: string; network: SolanaNetwork }): VoteSuggestion {
  const { sell, buy, memo, quotedAt } = row.suggestion;
  return {
    suggestionId: row.id,
    ruleId: row.ruleId,
    network: treasury.network,
    multisig: row.multisig,
    vault: treasury.address,
    sell: tokenText(BigInt(sell.amountRaw), sell.decimals, sell.symbol),
    receive: tokenText(BigInt(buy.amountRaw), buy.decimals, buy.symbol),
    quotedAt,
    memo,
    path: votePagePath(treasury.address, treasury.network, row.id),
    ruleText: row.suggestion.ruleText,
    now: row.suggestion.now,
  };
}

/** "sell 0.01 SOL for ~1.37 USDC inside the vault (Jupiter quote 2026-12-06 10:00 UTC)". */
export const suggestionSwapLine = (s: Pick<VoteSuggestion, "sell" | "receive" | "quotedAt">) =>
  `sell ${s.sell} for ~${s.receive} inside the vault (Jupiter quote ${quoteTime(s.quotedAt)})`;

/** "Thresh suggests: sell 0.01 SOL for about 1.37 USDC." (vote flow polish, 2026-12-06). */
export const suggestsLine = (s: { sell: string; receive: string }) => `Thresh suggests: sell ${s.sell} for about ${s.receive}.`;
/** The line under it: a suggestion puts nothing on chain. */
export const NOTHING_TRADED_LINE = "Nothing has been traded yet.";
/** The button under a suggestion's Telegram message; it opens the suggestion's page, where a member creates the proposal. */
export const CREATE_PROPOSAL_LABEL = "Create proposal";

/**
 * The Telegram message for a suggestion made in a chat (vote flow polish, 2026-12-06): "Thresh suggests: sell X for
 * about Y." / "Nothing has been traded yet.", then the mainnet warning on mainnet. The Create proposal button opens its
 * page; `link` is only for where no button can (it is then added under the text). Never "Thresh drafted". Pure.
 */
export function suggestionMessage(s: Pick<VoteSuggestion, "sell" | "receive" | "network">, link: string | null): string {
  return [suggestsLine(s), NOTHING_TRADED_LINE, ...(s.network === "mainnet" ? [MAINNET_VOTE_WARNING] : []), ...(link ? [link] : [])].join("\n");
}

/** "Thresh suggests: <swap line>. A member with Propose permission creates it: <link>" (the alert's line, from its stored swap line). */
export const suggestionLine = (swapLine: string, link: string | null) =>
  `Thresh suggests: ${swapLine}. A member with Propose permission creates it${link ? `: ${link}` : " from the treasury's Rules tab."}`;

/**
 * Whether the logged-in wallet may create the suggested proposal: a member with Propose (Initiate) permission, read
 * on chain. Vote or Execute alone are not enough; Squads checks it again on chain. Pure.
 */
export function createRight(wallet: string | null, members: readonly VoteMember[]): ActionRight {
  if (!wallet) return { allowed: false, reason: `${CREATE_LOGGED_OUT_LINE}.` };
  const member = members.find((m) => m.key === wallet);
  if (!member) return { allowed: false, reason: CREATE_NOT_MEMBER_LINE };
  if (!canInitiate(member.permissions)) return { allowed: false, reason: CREATE_NO_PROPOSE_LINE };
  return { allowed: true };
}

/**
 * Bytes kept free in the create transaction for what the member's wallet adds before signing: 128. Measured on
 * mainnet (2026-12-06, Phantom on multisig DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8, four signed Squads
 * transactions): 2 Lighthouse instructions (variant 6, 37 and 26 data bytes, one account each, already in the
 * transaction) take 71 bytes plus 32 for the Lighthouse program key = 103; the wallet also adds a compute unit price
 * next to the limit Thresh sets (12 bytes, the program key being there already) = 115; rounded up to 128 for a
 * longer assertion.
 */
export const CREATE_HEADROOM_BYTES = 128;

/** "Creating this costs about X SOL from your wallet (...)": X is the rent of the two new accounts plus the network fee, from the simulation. */
export function creationCostLine(lamports: number): string {
  return `Creating this costs about ${formatSol(lamports)} from your wallet (a deposit Squads holds for the proposal, plus the network fee).`;
}

/** How long a prepared create transaction may be signed and sent: about a blockhash's life (our choice). */
export const PREPARED_TTL_MS = 90_000;

/** The create transaction the server built for one member, saved until it is signed (or expires). */
export type PreparedCreate = {
  member: string;
  transactionIndex: number;
  /** Base64 of the unsigned transaction. */
  transaction: string;
  /** Unix milliseconds. */
  expiresAt: number;
};

export type PreparedCheck = { ok: true; prepared: PreparedCreate } | { ok: false; reason: string; rebuild: boolean };

/**
 * Whether a signed create may be sent now: there is a prepared transaction, for this wallet, not expired, and still
 * at the multisig's next transaction index (never a transaction built for a stale index). Pure.
 */
export function checkPrepared(prepared: PreparedCreate | null, ctx: { wallet: string; now: number; nextIndex: number }): PreparedCheck {
  if (!prepared) return { ok: false, reason: "Nothing was prepared to sign. Review again.", rebuild: true };
  if (prepared.member !== ctx.wallet) return { ok: false, reason: "This transaction was prepared for another wallet. Review again.", rebuild: true };
  if (ctx.now > prepared.expiresAt) return { ok: false, reason: "The review expired. Review again.", rebuild: true };
  if (prepared.transactionIndex !== ctx.nextIndex) return { ok: false, reason: STALE_INDEX_LINE, rebuild: true };
  return { ok: true, prepared };
}

/** Lamports a fee payer needs to stand in for a simulation (one signature, with room). */
export const FEE_PAYER_MIN_LAMPORTS = 1_000_000;

/** The member with the most SOL, to pay the simulated fee of a suggestion (never Thresh); null when none has enough. Pure. */
export function pickFeePayer(balances: readonly { key: string; lamports: number }[], min = FEE_PAYER_MIN_LAMPORTS): string | null {
  const best = [...balances].sort((a, b) => b.lamports - a.lamports)[0];
  return best && best.lamports >= min ? best.key : null;
}
