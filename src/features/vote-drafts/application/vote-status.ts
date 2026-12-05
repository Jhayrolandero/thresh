import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { StoredDraft } from "../data/squad-draft-repository";
import type { SquadsReader } from "../data/squads-chain";
import { draftLink, squadsProposalUrl } from "../domain/vote-draft";
import { voteStateOf, type VoteState } from "../domain/vote-status";

/** Votes listed per read: each costs one chain read. */
export const MAX_VOTES_LISTED = 10;

/** One vote Thresh drafted, as the chat reads it. */
export type VoteStatusRow = {
  /** The rule's words; null when the rule was deleted since (or the draft was not made for one). */
  rule: string | null;
  network: SolanaNetwork;
  status: VoteState;
  /** null when the chain could not be read. */
  approvals: number | null;
  /** Votes needed to pass; null when the chain could not be read. */
  threshold: number | null;
  /** The Squad in the Squads app (mainnet); null on devnet, where only Explorer has a view. */
  squadsLink: string | null;
  explorerLink: string;
  /** Unix milliseconds: when it was drafted. */
  draftedAt: number;
};

/** What reading a treasury's votes needs: chain reads and stored rows only. No sender, no store writes. */
export type VoteStatusDeps = {
  reader: Pick<SquadsReader, "readMultisig" | "readProposal">;
  drafts: (treasuryId: string) => Promise<StoredDraft[]>;
  rules: (treasuryId: string) => Promise<{ id: string; text: string }[]>;
};

export type VoteStatusTreasury = { id: string; network: SolanaNetwork; address: string };

/** Drafts whose proposal is read per call: every vote that could still be open is among them unless the treasury has more than this. */
export const MAX_VOTES_CHECKED = 40;

const SETTLED: readonly VoteState[] = ["executed", "rejected", "cancelled"];

/** What the chat gets: the votes shown, and how much was left out, so the answer never claims more than was read. */
export type VoteStatusResult = {
  votes: VoteStatusRow[];
  /** Older landed drafts whose proposals were not read (only the newest MAX_VOTES_CHECKED are): one of them could still be open. */
  notChecked: number;
  /** Finished votes (executed, rejected, cancelled) read but left out to keep the list short. */
  settledNotListed: number;
};

/**
 * The votes Thresh drafted for a treasury (on chain, newest first), each with its state now read from the
 * proposal account. Every landed draft is read, newest first, up to MAX_VOTES_CHECKED; every vote not yet
 * finished (open, approved, unknown) is listed, plus the newest finished ones up to MAX_VOTES_LISTED rows.
 * A proposal or multisig that can't be read leaves that vote's state "unknown" with the stored facts: never a
 * guess. Read-only.
 */
export async function readVoteStatus(deps: VoteStatusDeps, treasury: VoteStatusTreasury): Promise<VoteStatusResult> {
  const [stored, rules] = await Promise.all([deps.drafts(treasury.id), deps.rules(treasury.id)]);
  const landed = stored.filter((d) => d.status === "submitted").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const checked = landed.slice(0, MAX_VOTES_CHECKED);
  const multisigs = [...new Set(checked.map((d) => d.multisig))];
  const thresholds = new Map(
    await Promise.all(multisigs.map(async (m) => [m, (await deps.reader.readMultisig(m).catch(() => null))?.threshold ?? null] as const)),
  );
  const rows = await Promise.all(
    checked.map(async (draft): Promise<VoteStatusRow> => {
      const proposal = await deps.reader.readProposal(draft.multisig, draft.transactionIndex).catch(() => null);
      return {
        rule: rules.find((r) => r.id === draft.ruleId)?.text ?? null,
        network: treasury.network,
        status: voteStateOf(proposal?.status ?? null),
        approvals: proposal?.approvals ?? null,
        threshold: thresholds.get(draft.multisig) ?? null,
        squadsLink: squadsProposalUrl(treasury.network, treasury.address),
        explorerLink: draftLink(draft.signature, draft.proposalPda, treasury.network),
        draftedAt: draft.createdAt.getTime(),
      };
    }),
  );
  const finished = rows.filter((r) => SETTLED.includes(r.status));
  const pending = rows.filter((r) => !SETTLED.includes(r.status));
  const shownFinished = finished.slice(0, Math.max(0, MAX_VOTES_LISTED - pending.length));
  const votes = [...pending, ...shownFinished].sort((a, b) => b.draftedAt - a.draftedAt);
  return { votes, notChecked: landed.length - checked.length, settledNotListed: finished.length - shownFinished.length };
}
