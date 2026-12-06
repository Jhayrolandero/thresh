import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { MAINNET_VOTE_WARNING, draftLink } from "@/features/vote-drafts/domain/vote-draft";
import { suggestionLine } from "@/features/vote-drafts/domain/vote-suggestion";

import type { AlertFacts, AlertKind } from "./alert";

/** An alert as the Alerts tab and the dashboard show it. Plain data: it crosses to the browser. */
export type AlertView = {
  id: string;
  kind: AlertKind;
  title: string;
  body: string;
  source: string;
  /** Unix milliseconds. */
  createdAt: number;
  /** The drafted vote on Solana Explorer; null when the alert has none. */
  voteUrl: string | null;
  /** Why no vote was drafted, for a broken rule that got none; Thresh's suggestion while no member has created it. */
  voteNote: string | null;
  /** Said next to a mainnet vote's link: approving it trades real funds. */
  voteWarning: string | null;
};

type AlertRowLike = {
  id: string;
  kind: AlertKind;
  title: string;
  body: string;
  source: string;
  createdAt: Date;
  facts: unknown;
  draft: { signature: string | null; proposalPda: string } | null;
};

/** An alert row of a treasury on this network as the app shows it. */
export function toAlertView(row: AlertRowLike, network: SolanaNetwork): AlertView {
  const facts = row.facts as AlertFacts;
  const vote = facts.kind === "rule_broken" ? facts.vote : null;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    source: row.source,
    createdAt: row.createdAt.getTime(),
    voteUrl: row.draft ? draftLink(row.draft.signature, row.draft.proposalPda, network) : null,
    voteNote: vote?.status === "none" ? vote.reason : vote?.status === "suggested" && !row.draft ? suggestionLine(vote.swap, null) : null,
    voteWarning: row.draft && network === "mainnet" ? MAINNET_VOTE_WARNING : null,
  };
}
