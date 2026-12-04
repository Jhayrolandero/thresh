import { draftLink } from "@/features/vote-drafts/domain/vote-draft";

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
  /** Why no vote was drafted, for a broken rule that got none. */
  voteNote: string | null;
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

export function toAlertView(row: AlertRowLike): AlertView {
  const facts = row.facts as AlertFacts;
  const vote = facts.kind === "rule_broken" ? facts.vote : null;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    source: row.source,
    createdAt: row.createdAt.getTime(),
    voteUrl: row.draft ? draftLink(row.draft.signature, row.draft.proposalPda) : null,
    voteNote: vote?.status === "none" ? vote.reason : null,
  };
}
