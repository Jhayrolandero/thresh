"use server";

import { z } from "zod";

import { checkEditRights } from "@/features/auth/application/server-auth";
import { recordAfterResponse } from "@/features/ops/application/server-activity";
import type { ActionResult } from "@/features/rules/presentation/actions";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { draftVoteForRule } from "../application/server-vote-drafts";
import { DraftTransactionError } from "../data/draft-errors";
import type { DraftOutcome } from "../domain/vote-draft";

const input = z.object({ address: z.string().refine(isSolanaAddress), network: z.enum(SOLANA_NETWORKS), ruleId: z.uuid() });

/** "Draft a vote" on a broken rule row: a Squads proposal members vote on (devnet: a stand-in transfer; mainnet: a swap inside the vault). Thresh never approves or executes. */
export async function draftVoteAction(raw: unknown): Promise<ActionResult<DraftOutcome>> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That rule is not valid." };
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
  let outcome: DraftOutcome;
  try {
    outcome = await draftVoteForRule(parsed.data, parsed.data.ruleId);
  } catch (error) {
    // Program errors are safe to show; anything else (RPC or driver errors can carry hosts or keys) is not.
    if (error instanceof DraftTransactionError) return { ok: false, error: `Couldn't draft the vote on ${parsed.data.network}: ${error.message}` };
    return { ok: false, error: "Couldn't draft the vote. Try again in a moment." };
  }
  // A refused draft, or one that was already open, made nothing new.
  if (outcome.status === "drafted") recordAfterResponse({ action: "vote_draft", wallet: allowed.wallet, treasury: parsed.data });
  return { ok: true, data: outcome };
}
