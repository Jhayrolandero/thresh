import { swapFromMemo } from "@/features/vote-drafts/domain/draft-memo";
import { draftLink } from "@/features/vote-drafts/domain/vote-draft";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { formatUtc } from "./format";
import type { HistoryRow } from "./history-row";

/** A vote Thresh drafted, with what its stored row can't say (the rule's words, and the memo and creator read from chain). */
export type VoteEntry = {
  draftId: string;
  /** The Squads transaction index: the proposal number. */
  transactionIndex: number;
  signature: string | null;
  proposalPda: string;
  /** The rule's words; null when the rule was deleted since, or the draft was not made for one. */
  rule: string | null;
  /** The Memo written into the vote on chain; null when it could not be read. */
  memo: string | null;
  /** Who created the proposal on chain (Thresh's proposer); null when it could not be read. */
  creator: string | null;
  /** Unix milliseconds: when it was drafted. */
  createdAtMs: number;
};

/** Shown where a detail can't be read, as the design does. */
const ON_CHAIN = "Details on chain";
const NONE = "—";

export function voteRow(vote: VoteEntry, network: SolanaNetwork): HistoryRow {
  const swap = swapFromMemo(vote.memo);
  // A rule's words can end in a full stop ("...today."): drop it before appending to the sentence.
  const rule = vote.rule?.replace(/[.\s]+$/, "") || null;
  const detail = rule ? (swap ? `${rule}: swap inside the vault` : rule) : ON_CHAIN;
  return {
    id: `vote:${vote.draftId}`,
    kind: "vote",
    icon: "⇄",
    iconTone: "accent",
    title: swap ? `Swap proposal #${vote.transactionIndex}` : `Proposal #${vote.transactionIndex}`,
    titleTone: "accent",
    detail,
    amount: swap ? `${swap.sell} → ~${swap.receive}` : NONE,
    amountTone: swap ? "neutral" : "dim",
    address: vote.creator ? `${shortenAddress(vote.creator)} (Thresh)` : "Thresh",
    timeMs: vote.createdAtMs,
    date: formatUtc(vote.createdAtMs),
    href: draftLink(vote.signature, vote.proposalPda, network),
  };
}
