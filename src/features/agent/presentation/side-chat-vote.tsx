import { CheckIcon, ExternalLinkIcon, TriangleAlertIcon, VoteIcon } from "lucide-react";

import { formatSol } from "@/features/vote-drafts/domain/draft-size";
import { quoteTime } from "@/features/vote-drafts/domain/swap-plan";
import { MAINNET_VOTE_WARNING, STALE_QUOTE_LINE, type VoteDraft } from "@/features/vote-drafts/domain/vote-draft";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

/** What executing the vote does, in one line: the card's title (the same words the vote's proposal card uses). */
function headline(draft: VoteDraft): string {
  if (draft.network === "devnet") {
    return draft.transfer ? `Stand-in vote: send ${formatSol(draft.transfer.lamports)} out of the vault` : "Stand-in vote: a SOL transfer out of the vault";
  }
  if (draft.swap) return `Swap inside the vault: sell ${draft.swap.sell} for ~${draft.swap.receive}`;
  if (draft.action === "swap") return "Swap inside the vault (amounts in the memo)";
  if (draft.action === "memo") return "Memo-only vote: executing it moves nothing";
  return "Vault transaction (see the memo)";
}

/** The rows the real draft has, and only those: nothing is filled in for a field the draft does not carry. */
function rowsOf(draft: VoteDraft): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (draft.swap) {
    rows.push({ label: "Sell", value: draft.swap.sell });
    rows.push({ label: "Receive about", value: draft.swap.receive });
    rows.push({ label: "At least", value: `${draft.swap.minimumReceive} · ${draft.swap.slippageBps / 100}% slippage` });
    rows.push({ label: "Price impact", value: `~${draft.swap.priceImpactPct}%` });
  }
  if (draft.transfer) {
    rows.push({ label: "Send", value: formatSol(draft.transfer.lamports) });
    rows.push({ label: "To", value: shortenAddress(draft.transfer.destination) });
  }
  rows.push({ label: "Needs", value: `${draft.threshold} ${draft.threshold === 1 ? "approval" : "approvals"} to pass` });
  rows.push({ label: "Network", value: draft.network });
  return rows;
}

/**
 * A vote Thresh drafted (HFSideChatAction), mapped onto the real draft: the card with what the vote does, then
 * "Draft #N is in Squads" with its link. draft_vote makes the draft at once, so there is no Create / Edit / Cancel step.
 * The mainnet warning and the stale-quote line stay: approving a mainnet vote trades real funds.
 */
export function SideChatVote({ draft, note }: { draft: VoteDraft; note?: string }) {
  const mainnet = draft.network === "mainnet";
  const link = draft.squadsUrl ?? draft.explorerUrl;
  const votes = draft.proposal ? `${draft.proposal.approvals} of ${draft.threshold} votes · ${draft.proposal.status}` : "votes could not be read";
  return (
    <>
      <section data-proposal-card="" data-proposal-network={draft.network} className="overflow-hidden rounded-[10px] border border-primary/35 bg-card">
        <div className="flex items-center gap-2.5 border-b border-primary/35 bg-primary/12 px-3.5 py-3">
          <VoteIcon className="size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
          <span className="font-bold [overflow-wrap:anywhere]">{headline(draft)}</span>
        </div>
        <div className="px-3.5 pt-2 pb-3">
          {rowsOf(draft).map((row) => (
            <div key={row.label} className="flex items-baseline gap-3 py-[5px] text-[13px]">
              <span className="text-muted-foreground">{row.label}</span>
              <span className="ml-auto text-right font-mono [overflow-wrap:anywhere]">{row.value}</span>
            </div>
          ))}
          {mainnet && (
            <p data-mainnet-warning="" className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent-text">
              <TriangleAlertIcon className="size-3.5" aria-hidden="true" />
              {MAINNET_VOTE_WARNING}
            </p>
          )}
          {draft.memo && <p className="mt-2 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{draft.memo}</p>}
        </div>
      </section>
      <p className="text-xs text-dim">
        {note ? `${note} ` : ""}
        {draft.swap ? `Jupiter quote ${quoteTime(draft.swap.quotedAt)}: ${STALE_QUOTE_LINE}. ` : draft.action === "swap" ? `Jupiter quote time in the memo: ${STALE_QUOTE_LINE}. ` : ""}
        Members vote on it in Squads; Thresh can&apos;t approve or execute it.
        {mainnet ? "" : " Devnet only: open it on Solana Explorer."}
      </p>
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3.5 py-3">
        <span className="grid size-[26px] shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
          <CheckIcon className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">Draft #{draft.transactionIndex} is in Squads</span>
          <span className="text-xs text-dim">{votes}</span>
        </div>
        <a
          href={link}
          target="_blank"
          rel="noreferrer"
          data-squads-link=""
          className="ml-auto inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-md border border-line-2 bg-card px-2.5 text-[13px] font-semibold outline-none transition-colors hover:border-dim focus-visible:outline-2 focus-visible:outline-ring"
        >
          Open
          <ExternalLinkIcon className="size-[13px]" strokeWidth={1.75} aria-hidden="true" />
        </a>
      </div>
    </>
  );
}
