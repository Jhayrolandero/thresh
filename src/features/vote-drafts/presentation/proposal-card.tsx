import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import { formatSol } from "../domain/draft-size";
import { cardStateOf, kickerOf, readingFromMemo, swapTitle, votesSummary, whyLine } from "../domain/vote-card";
import type { VoteDraft } from "../domain/vote-draft";
import { CardFrame, Details, Seats, detailLink } from "./card-frame";
import { VotePanel, type CardRule } from "./vote-panel";

/** The card's title: the swap in words, or what a vote that isn't a swap does. */
function titleOf(draft: VoteDraft): string {
  if (draft.network === "devnet") {
    return draft.transfer ? `Stand-in vote: send ${formatSol(draft.transfer.lamports)} out of the vault` : "Stand-in vote: a SOL transfer out of the vault";
  }
  if (draft.swap) return swapTitle(draft.swap);
  if (draft.action === "swap") return "Swap inside the vault (amounts in the memo)";
  if (draft.action === "memo") return "Memo-only vote: executing it moves nothing";
  return "Vault transaction (see the memo)";
}

/**
 * A Squads vote Thresh drafted, as the one card of the vote flow design: the kicker (proposal number, "real money" on
 * mainnet) and status, the swap in words, why, the votes and the buttons this member can use, and Details. Members vote
 * on it (the vote panel, for the logged-in wallet) or in Squads; Thresh cannot approve or execute. `rule` is the rule
 * behind it as the Rules tab reads it now.
 */
export function ProposalCard({ draft, note, rule, className }: { draft: VoteDraft; note?: string; rule?: CardRule; className?: string }) {
  const status = draft.proposal?.status ?? "Unknown";
  return (
    <section data-proposal-card="" data-proposal-status={status} data-proposal-network={draft.network} className={cn("flex flex-col gap-2", className)}>
      {draft.draftId ? (
        <VotePanel draftId={draft.draftId} rule={rule} madeAtMs={draft.swap?.quotedAt ?? null} minimumReceive={draft.swap?.minimumReceive} />
      ) : (
        <StaticCard draft={draft} rule={rule} />
      )}
      {note && <p className="text-[12.5px] text-dim">{note}</p>}
    </section>
  );
}

/** A draft found on chain with no stored row has no vote panel: the same card, read-only, from what the draft carries. */
function StaticCard({ draft, rule }: { draft: VoteDraft; rule?: CardRule }) {
  const state = cardStateOf(draft.proposal?.status ?? null, false);
  const memo = readingFromMemo(draft.memo);
  const summary = votesSummary({ state, approved: draft.proposal?.approvals ?? 0, rejected: draft.proposal?.rejections ?? 0, threshold: draft.threshold, voters: draft.voters, voted: null });
  return (
    <CardFrame
      state={state}
      kicker={kickerOf({ state, network: draft.network, transactionIndex: draft.transactionIndex })}
      title={titleOf(draft)}
      why={whyLine({ ruleText: rule?.text ?? memo?.ruleText ?? null, share: rule?.share ?? null, now: rule?.now ?? null, then: memo?.now ?? null })}
      notice={null}
      left={
        summary && (
          <>
            <Seats seats={summary.seats} />
            <span data-proposal-votes="" className="text-[14px]">
              {summary.line}
            </span>
          </>
        )
      }
      details={
        <Details>
          {draft.swap && (
            <span data-quote-time="">
              Price from Jupiter at {new Date(draft.swap.quotedAt).toISOString().slice(0, 16).replace("T", " ")} UTC · at least {draft.swap.minimumReceive} or it doesn&apos;t run
            </span>
          )}
          {draft.transfer && <span>To {shortenAddress(draft.transfer.destination)}</span>}
          <span>
            Squads proposal #{draft.transactionIndex} · {draft.network} · squad {shortenAddress(draft.multisig)} · {draft.proposal?.status ?? "status unknown"}
          </span>
          <span className="flex flex-wrap gap-4">
            <a href={draft.explorerUrl} target="_blank" rel="noreferrer" data-explorer-link="" className={detailLink}>
              Solana Explorer ↗
            </a>
            {draft.squadsUrl && (
              <a href={draft.squadsUrl} target="_blank" rel="noreferrer" data-squads-link="" className={detailLink}>
                Squads app ↗
              </a>
            )}
          </span>
        </Details>
      }
    />
  );
}
