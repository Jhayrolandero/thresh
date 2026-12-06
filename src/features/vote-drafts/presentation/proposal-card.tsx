import { ExternalLinkIcon, TriangleAlertIcon } from "lucide-react";

import { DitherArt } from "@/common/dither/dither-art";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import { formatSol } from "../domain/draft-size";
import { quoteTime } from "../domain/swap-plan";
import { MAINNET_VOTE_WARNING, STALE_QUOTE_LINE, type VoteDraft } from "../domain/vote-draft";
import { VotePanel } from "./vote-panel";

const STATUS_STYLE: Record<string, string> = {
  Active: "border-primary text-accent-text",
  Draft: "border-line-2 text-foreground",
};

const LINK = "inline-flex h-[30px] items-center gap-1.5 border border-border bg-card px-3 text-[13px] font-medium transition-colors hover:border-line-2 hover:bg-raise";
const CAP = "font-mono text-[11px] tracking-[0.08em] uppercase text-dim";

/** The card's headline: what executing the vote does. */
function headline(draft: VoteDraft): string {
  if (draft.network === "devnet") {
    return draft.transfer ? `Stand-in vote: send ${formatSol(draft.transfer.lamports)} out of the vault` : "Stand-in vote: a SOL transfer out of the vault";
  }
  if (draft.swap) return `Swap inside the vault: sell ${draft.swap.sell} for ~${draft.swap.receive}`;
  if (draft.action === "swap") return "Swap inside the vault (amounts in the memo)";
  if (draft.action === "memo") return "Memo-only vote: executing it moves nothing";
  return "Vault transaction (see the memo)";
}

/**
 * A Squads vote Thresh drafted (AgentKit board 8, "Review card", in its
 * drafted state): proposal number, status, votes so far of the threshold,
 * what the vote does and its links. On mainnet the vote is a swap inside the
 * vault (or memo-only): the card says approving it trades real funds, shows
 * the quote time and that the price may have moved. Members vote under it
 * (the vote panel, for the logged-in wallet) or in Squads; Thresh cannot
 * approve or execute.
 */
export function ProposalCard({ draft, note, className }: { draft: VoteDraft; note?: string; className?: string }) {
  const status = draft.proposal?.status ?? "Unknown";
  const mainnet = draft.network === "mainnet";
  return (
    <section data-proposal-card="" data-proposal-status={status} data-proposal-network={draft.network} className={cn("relative flex flex-col gap-3 overflow-hidden border border-border bg-card p-5", className)}>
      <DitherArt variant="ring" tone="teal" className="absolute" style={{ width: 120, height: 120, top: 70, right: -44 }} />
      <div className="relative flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className={CAP}>
            Squads proposal · #{draft.transactionIndex} · {draft.network}
          </span>
          <span className="text-[15.5px] leading-snug font-semibold">{headline(draft)}</span>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <a href={draft.explorerUrl} target="_blank" rel="noreferrer" data-explorer-link="" className={LINK}>
            Explorer
            <ExternalLinkIcon className="size-3.5" />
          </a>
          {draft.squadsUrl && (
            <a href={draft.squadsUrl} target="_blank" rel="noreferrer" data-squads-link="" className={LINK}>
              Squads
              <ExternalLinkIcon className="size-3.5" />
            </a>
          )}
        </div>
      </div>
      <div className="relative flex flex-col gap-3">
        {mainnet && (
          <p data-mainnet-warning="" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent-text">
            <TriangleAlertIcon className="size-3.5" aria-hidden />
            {MAINNET_VOTE_WARNING}
          </p>
        )}
        {draft.memo && <p className="text-[13.5px] text-muted-foreground [overflow-wrap:anywhere]">{draft.memo}</p>}
        <div className="flex flex-wrap items-center gap-4 border border-border bg-raise px-3.5 py-3">
          <span data-proposal-state="" className={cn("inline-flex h-[22px] items-center rounded-full border px-2.5 font-mono text-[11px]", STATUS_STYLE[status] ?? "border-line-2 text-muted-foreground")}>
            {status}
          </span>
          {/* With a vote panel below, the votes are read live there (who approved, of how many). */}
          {!draft.draftId && (
            <div className="flex flex-col gap-0.5">
              <span className={CAP}>Votes</span>
              <span data-proposal-votes="" className="font-mono text-[13px]">
                {draft.proposal ? draft.proposal.approvals : "?"} of {draft.threshold}
              </span>
            </div>
          )}
          {draft.transfer && (
            <div className="flex flex-col gap-0.5">
              <span className={CAP}>To</span>
              <span className="font-mono text-[13px] text-muted-foreground">{shortenAddress(draft.transfer.destination)}</span>
            </div>
          )}
          {draft.swap && (
            <div className="flex flex-col gap-0.5">
              <span className={CAP}>At least</span>
              <span className="font-mono text-[13px] text-muted-foreground">
                {draft.swap.minimumReceive} · {draft.swap.slippageBps / 100}% slippage
              </span>
            </div>
          )}
        </div>
        {(draft.swap || draft.action === "swap") && (
          <p data-quote-time="" className="text-[12.5px] text-dim">
            {draft.swap ? `Jupiter quote ${quoteTime(draft.swap.quotedAt)}: ` : "Jupiter quote time in the memo: "}
            {STALE_QUOTE_LINE}.
          </p>
        )}
        {draft.draftId && <VotePanel draftId={draft.draftId} />}
        <p className="text-[12.5px] text-dim">
          {note ? `${note} ` : ""}Members vote here with their own wallet, or in Squads; Thresh can&apos;t approve or execute it.
          {mainnet ? " Open it in the Squads app or on Solana Explorer." : " Devnet only: open it on Solana Explorer."}
        </p>
      </div>
    </section>
  );
}
