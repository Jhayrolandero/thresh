import { ExternalLinkIcon, TriangleAlertIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { readServerSession } from "@/features/auth/application/server-auth";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { getSuggestion } from "../application/server-create-proposals";
import { getVote } from "../application/server-votes";
import type { VoteView } from "../application/vote-on-draft";
import { MAINNET_VOTE_WARNING, STALE_QUOTE_LINE } from "../domain/vote-draft";
import { SuggestionCard } from "./suggestion-card";
import { VotePanel } from "./vote-panel";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK = "inline-flex h-[30px] items-center gap-1.5 border border-border bg-card px-3 text-[13px] font-medium transition-colors hover:border-line-2 hover:bg-raise";
const CAP = "font-mono text-[11px] tracking-[0.08em] uppercase text-dim";

/**
 * The vote page of a drafted vote (Telegram's Vote button opens it): the
 * proposal read on chain now (status, votes of the threshold, who approved,
 * what executing it does, the memo) and the vote panel for the logged-in
 * wallet. The draft id decides the vote; an address that isn't its treasury is a 404.
 */
export async function VoteRoute({ params }: { params: Promise<{ address: string; draftId: string }> }) {
  const { address, draftId } = await params;
  if (!isSolanaAddress(address) || !UUID.test(draftId)) notFound();
  await connection();
  const session = await readServerSession();
  let vote: VoteView | null;
  try {
    vote = await getVote(draftId, session?.wallet ?? null);
  } catch {
    return <Message>Couldn&apos;t read this vote on chain just now. Try again in a moment.</Message>;
  }
  if (!vote) return SuggestionPage({ address, draftId, wallet: session?.wallet ?? null, walletName: session?.walletName ?? null });
  if (vote.vault !== address) notFound();
  const mainnet = vote.network === "mainnet";
  const status = vote.proposal?.status ?? "Unknown";

  return (
    <section data-vote-page="" data-proposal-status={status} data-proposal-network={vote.network} className="relative flex max-w-3xl flex-col gap-4 overflow-hidden border border-border bg-card p-5">
      <div aria-hidden className="t-obj t-obj-teal t-ring" style={{ width: 120, height: 120, top: 70, right: -44 }} />
      <div className="relative flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className={CAP}>
            Squads proposal · #{vote.transactionIndex} · {vote.network} · {status}
          </span>
          <h1 className="text-[17px] leading-snug font-semibold" data-vote-effect="">
            {vote.effect}
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <a href={vote.explorerUrl} target="_blank" rel="noreferrer" className={LINK}>
            Explorer
            <ExternalLinkIcon className="size-3.5" />
          </a>
          {vote.squadsUrl && (
            <a href={vote.squadsUrl} target="_blank" rel="noreferrer" className={LINK}>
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
        {vote.memo && <p className="text-[13.5px] text-muted-foreground [overflow-wrap:anywhere]">{vote.memo}</p>}
        {vote.swap && (
          <p data-quote-time="" className="text-[12.5px] text-dim">
            Jupiter quote {vote.swap.quotedAt}: {STALE_QUOTE_LINE}.
          </p>
        )}
        <VotePanel draftId={vote.draftId} initial={{ vote, walletName: session?.walletName ?? null }} walletBrowse />
        <p className="text-[12.5px] text-dim">Members vote here with their own wallet, or in Squads. Thresh can&apos;t approve or execute it.</p>
      </div>
    </section>
  );
}

/** A suggestion's page (Level 1): the Telegram link opens it; once a member creates the proposal the same id is its vote page. */
async function SuggestionPage({ address, draftId, wallet, walletName }: { address: string; draftId: string; wallet: string | null; walletName: string | null }) {
  let view: Awaited<ReturnType<typeof getSuggestion>>;
  try {
    view = await getSuggestion(draftId, wallet);
  } catch {
    return <Message>Couldn&apos;t read this suggestion just now. Try again in a moment.</Message>;
  }
  if (!view || view.suggestion.vault !== address) notFound();
  return <SuggestionCard suggestion={view.suggestion} initial={{ view, walletName }} className="max-w-3xl" />;
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center py-24">
      <p className="max-w-md text-center text-[15px] text-muted-foreground">{children}</p>
    </div>
  );
}

export function VoteSkeleton() {
  return <div className="t-shimmer h-64 max-w-3xl border border-border" aria-busy="true" />;
}
