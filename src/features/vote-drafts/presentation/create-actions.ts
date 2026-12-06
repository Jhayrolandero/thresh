"use server";

import { z } from "zod";

import { readServerSession } from "@/features/auth/application/server-auth";

import { NO_SUGGESTION_LINE, type CreateResult, type CreatedProposal, type PreparedCreateView, type SuggestionView } from "../application/create-proposal";
import { getSuggestion, prepareServerCreate, submitServerCreate } from "../application/server-create-proposals";

/**
 * The create panel's server side (Level 1). The wallet is always the logged-in session's: the page never says
 * which wallet creates, and a transaction signed by any other wallet, or not the one built for it, is refused.
 */
const suggestion = z.object({ suggestionId: z.uuid() });
/** A v0 transaction is at most 1232 bytes: its base64 fits well under this. */
const signed = suggestion.extend({ transaction: z.string().min(1).max(2048) });

const sessionWallet = async () => (await readServerSession())?.wallet ?? null;

/** The panel's state: the suggestion, and the wallet app the session logged in with (display and wallet choice only, never trusted). */
export type CreatePanelState = { view: SuggestionView; walletName: string | null };

export async function suggestionStateAction(raw: unknown): Promise<CreateResult<CreatePanelState>> {
  const parsed = suggestion.safeParse(raw);
  if (!parsed.success) return { ok: false, error: NO_SUGGESTION_LINE };
  try {
    const session = await readServerSession();
    const view = await getSuggestion(parsed.data.suggestionId, session?.wallet ?? null);
    return view ? { ok: true, data: { view, walletName: session?.walletName ?? null } } : { ok: false, error: NO_SUGGESTION_LINE };
  } catch {
    return { ok: false, error: "Couldn't read the suggestion just now. Try again in a moment." };
  }
}

/** Builds and simulates the member's create from a fresh quote; nothing is signed or sent. */
export async function prepareCreateAction(raw: unknown): Promise<CreateResult<PreparedCreateView>> {
  const parsed = suggestion.safeParse(raw);
  if (!parsed.success) return { ok: false, error: NO_SUGGESTION_LINE };
  return prepareServerCreate(parsed.data.suggestionId, await sessionWallet());
}

/** Sends the create the logged-in member signed, when it is the one built for them at the multisig's next index. */
export async function submitCreateAction(raw: unknown): Promise<CreateResult<CreatedProposal>> {
  const parsed = signed.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That isn't a signed proposal." };
  return submitServerCreate(parsed.data.suggestionId, await sessionWallet(), parsed.data.transaction);
}
