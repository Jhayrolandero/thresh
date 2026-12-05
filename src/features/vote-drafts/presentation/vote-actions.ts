"use server";

import { z } from "zod";

import { readServerSession } from "@/features/auth/application/server-auth";

import { getVote, prepareServerVote, submitServerVote } from "../application/server-votes";
import { NO_DRAFT_LINE, type PreparedVote, type SubmittedVote, type VoteResult, type VoteView } from "../application/vote-on-draft";
import { VOTE_ACTIONS } from "../domain/vote-rights";

/**
 * The vote panel's server side. The wallet is always the logged-in session's
 * (Sign In With Solana): the page never says which wallet votes, and a
 * transaction signed by any other wallet is refused.
 */
const draft = z.object({ draftId: z.uuid() });
const action = draft.extend({ action: z.enum(VOTE_ACTIONS) });
/** A v0 transaction is at most 1232 bytes: its base64 fits well under this. */
const signed = action.extend({ transaction: z.string().min(1).max(2048) });

const sessionWallet = async () => (await readServerSession())?.wallet ?? null;

/** The panel's state: the vote, and the wallet app the session logged in with (display and wallet choice only, never trusted). */
export type VotePanelState = { vote: VoteView; walletName: string | null };

/** The vote read on chain now, with what the logged-in wallet may do. */
export async function voteStateAction(raw: unknown): Promise<VoteResult<VotePanelState>> {
  const parsed = draft.safeParse(raw);
  if (!parsed.success) return { ok: false, error: NO_DRAFT_LINE };
  try {
    const session = await readServerSession();
    const view = await getVote(parsed.data.draftId, session?.wallet ?? null);
    return view ? { ok: true, data: { vote: view, walletName: session?.walletName ?? null } } : { ok: false, error: NO_DRAFT_LINE };
  } catch {
    return { ok: false, error: "Couldn't read the vote on chain just now. Try again in a moment." };
  }
}

/** Builds and simulates the unsigned transaction for the logged-in wallet; nothing is signed or sent. */
export async function prepareVoteAction(raw: unknown): Promise<VoteResult<PreparedVote>> {
  const parsed = action.safeParse(raw);
  if (!parsed.success) return { ok: false, error: NO_DRAFT_LINE };
  return prepareServerVote(parsed.data.draftId, await sessionWallet(), parsed.data.action);
}

/** Sends the transaction the logged-in wallet signed, when it is the vote that was built for it. */
export async function submitVoteAction(raw: unknown): Promise<VoteResult<SubmittedVote>> {
  const parsed = signed.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That isn't a signed vote." };
  return submitServerVote(parsed.data.draftId, await sessionWallet(), parsed.data.action, parsed.data.transaction);
}
