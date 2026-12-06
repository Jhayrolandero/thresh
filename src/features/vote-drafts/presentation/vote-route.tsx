import { notFound } from "next/navigation";
import { connection } from "next/server";

import { readServerSession } from "@/features/auth/application/server-auth";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { getSuggestion } from "../application/server-create-proposals";
import { getVote } from "../application/server-votes";
import type { VoteView } from "../application/vote-on-draft";
import { CREATE_PARAM } from "../domain/vote-draft";
import { SuggestionCard } from "./suggestion-card";
import { VotePanel } from "./vote-panel";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The vote page of a drafted vote (Telegram's Vote button opens it): the
 * proposal read on chain now (status, votes of the threshold, who approved,
 * what executing it does, the memo) and the vote panel for the logged-in
 * wallet. The draft id decides the vote; an address that isn't its treasury is a 404.
 */
export async function VoteRoute({ params, searchParams }: { params: Promise<{ address: string; draftId: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { address, draftId } = await params;
  const openCreate = (await searchParams)?.[CREATE_PARAM] === "1";
  if (!isSolanaAddress(address) || !UUID.test(draftId)) notFound();
  await connection();
  const session = await readServerSession();
  let vote: VoteView | null;
  try {
    vote = await getVote(draftId, session?.wallet ?? null);
  } catch {
    return <Message>Couldn&apos;t read this vote on chain just now. Try again in a moment.</Message>;
  }
  if (!vote) return SuggestionPage({ address, draftId, wallet: session?.wallet ?? null, walletName: session?.walletName ?? null, openCreate });
  if (vote.vault !== address) notFound();
  const status = vote.proposal?.status ?? "Unknown";

  return (
    <section data-vote-page="" data-proposal-status={status} data-proposal-network={vote.network} className="max-w-3xl">
      <VotePanel draftId={vote.draftId} initial={{ vote, walletName: session?.walletName ?? null }} walletBrowse />
    </section>
  );
}

/** A suggestion's page (Level 1): the Telegram link opens it; once a member creates the proposal the same id is its vote page. */
async function SuggestionPage({ address, draftId, wallet, walletName, openCreate }: { address: string; draftId: string; wallet: string | null; walletName: string | null; openCreate: boolean }) {
  let view: Awaited<ReturnType<typeof getSuggestion>>;
  try {
    view = await getSuggestion(draftId, wallet);
  } catch {
    return <Message>Couldn&apos;t read this suggestion just now. Try again in a moment.</Message>;
  }
  if (!view || view.suggestion.vault !== address) notFound();
  return <SuggestionCard suggestion={view.suggestion} initial={{ view, walletName }} openCreate={openCreate} className="max-w-3xl" />;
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
