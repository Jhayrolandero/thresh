import { ExternalLinkIcon } from "lucide-react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import { formatSol } from "../domain/draft-size";
import type { VoteDraft } from "../domain/vote-draft";

const STATUS_STYLE: Record<string, string> = {
  Active: "border-primary text-primary",
  Draft: "border-foreground text-foreground",
};

/**
 * A Squads vote Thresh drafted (AgentKit board 8, "Review card", in its
 * drafted state): proposal number, status, votes so far of the threshold,
 * the stand-in transfer and a devnet explorer link. Members vote in Squads;
 * Thresh cannot approve or execute.
 */
export function ProposalCard({ draft, note, className }: { draft: VoteDraft; note?: string; className?: string }) {
  const status = draft.proposal?.status ?? "Unknown";
  const votes = draft.proposal ? `${draft.proposal.approvals} of ${draft.threshold} votes` : `? of ${draft.threshold} votes`;
  return (
    <section data-proposal-card="" data-proposal-status={status} className={cn("rounded-2xl border border-input bg-card p-4", className)}>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs font-semibold tracking-[0.1em] text-muted-foreground uppercase">Squads proposal · #{draft.transactionIndex} · devnet</span>
          <span className="mt-1 text-[15px] leading-snug font-semibold">
            {draft.transfer
              ? `Stand-in vote: send ${formatSol(draft.transfer.lamports)} out of the vault`
              : "Stand-in vote: a SOL transfer out of the vault"}
          </span>
        </div>
        <a
          href={draft.explorerUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-secondary px-3 text-[13px] font-semibold hover:border-muted-foreground"
        >
          Explorer
          <ExternalLinkIcon className="size-3.5" />
        </a>
      </div>
      <div className="mt-3.5 flex flex-col gap-3">
        {draft.memo && <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{draft.memo}</p>}
        <div className="flex flex-wrap items-center gap-4 rounded-xl bg-secondary px-3.5 py-3 text-[13px] font-medium">
          <span data-proposal-state="" className={cn("inline-flex h-[22px] items-center rounded-full border px-2 font-mono text-[11px]", STATUS_STYLE[status] ?? "border-input text-muted-foreground")}>
            {status}
          </span>
          <span data-proposal-votes="">{votes}</span>
          {draft.transfer && <span className="font-mono text-xs text-muted-foreground">to {shortenAddress(draft.transfer.destination)}</span>}
        </div>
        <p className="text-[12.5px] text-muted-foreground">
          {note ? `${note} ` : ""}Members vote on it in Squads; Thresh can&apos;t approve or execute it. Devnet only: open it on Solana Explorer.
        </p>
      </div>
    </section>
  );
}
