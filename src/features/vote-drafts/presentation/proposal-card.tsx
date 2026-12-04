import { ExternalLinkIcon, TriangleAlertIcon } from "lucide-react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import { formatSol } from "../domain/draft-size";
import { quoteTime } from "../domain/swap-plan";
import { MAINNET_VOTE_WARNING, STALE_QUOTE_LINE, type VoteDraft } from "../domain/vote-draft";

const STATUS_STYLE: Record<string, string> = {
  Active: "border-primary text-primary",
  Draft: "border-foreground text-foreground",
};

const LINK = "inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-secondary px-3 text-[13px] font-semibold hover:border-muted-foreground";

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
 * the quote time and that the price may have moved. Members vote in Squads;
 * Thresh cannot approve or execute.
 */
export function ProposalCard({ draft, note, className }: { draft: VoteDraft; note?: string; className?: string }) {
  const status = draft.proposal?.status ?? "Unknown";
  const votes = draft.proposal ? `${draft.proposal.approvals} of ${draft.threshold} votes` : `? of ${draft.threshold} votes`;
  const mainnet = draft.network === "mainnet";
  return (
    <section data-proposal-card="" data-proposal-status={status} data-proposal-network={draft.network} className={cn("rounded-2xl border border-input bg-card p-4", className)}>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs font-semibold tracking-[0.1em] text-muted-foreground uppercase">
            Squads proposal · #{draft.transactionIndex} · {draft.network}
          </span>
          <span className="mt-1 text-[15px] leading-snug font-semibold">{headline(draft)}</span>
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
      <div className="mt-3.5 flex flex-col gap-3">
        {mainnet && (
          <p data-mainnet-warning="" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary">
            <TriangleAlertIcon className="size-3.5" aria-hidden />
            {MAINNET_VOTE_WARNING}
          </p>
        )}
        {draft.memo && <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{draft.memo}</p>}
        <div className="flex flex-wrap items-center gap-4 rounded-xl bg-secondary px-3.5 py-3 text-[13px] font-medium">
          <span data-proposal-state="" className={cn("inline-flex h-[22px] items-center rounded-full border px-2 font-mono text-[11px]", STATUS_STYLE[status] ?? "border-input text-muted-foreground")}>
            {status}
          </span>
          <span data-proposal-votes="">{votes}</span>
          {draft.transfer && <span className="font-mono text-xs text-muted-foreground">to {shortenAddress(draft.transfer.destination)}</span>}
          {draft.swap && (
            <span className="font-mono text-xs text-muted-foreground">
              at least {draft.swap.minimumReceive} · {draft.swap.slippageBps / 100}% slippage
            </span>
          )}
        </div>
        {(draft.swap || draft.action === "swap") && (
          <p data-quote-time="" className="text-[12.5px] text-muted-foreground">
            {draft.swap ? `Jupiter quote ${quoteTime(draft.swap.quotedAt)}: ` : "Jupiter quote time in the memo: "}
            {STALE_QUOTE_LINE}.
          </p>
        )}
        <p className="text-[12.5px] text-muted-foreground">
          {note ? `${note} ` : ""}Members vote on it in Squads; Thresh can&apos;t approve or execute it.
          {mainnet ? " Open it in the Squads app or on Solana Explorer." : " Devnet only: open it on Solana Explorer."}
        </p>
      </div>
    </section>
  );
}
