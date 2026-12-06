import { isSuggestion, type DraftOutcome } from "@/features/vote-drafts/domain/vote-draft";
import { suggestionSwapLine } from "@/features/vote-drafts/domain/vote-suggestion";

import type { VoteResult } from "./process-treasury";

/**
 * The vote a broken rule got, from what drafting answered: a refusal says why there is none; a suggestion (new or the
 * rule's open one: Thresh never creates a proposal on chain) is linked by its own id; a proposal a member already
 * created for the rule that is still open is linked by the stored draft's id (`draftIdOf`, by its proposal address).
 */
export async function voteResultOf(outcome: DraftOutcome, draftIdOf: (proposalPda: string) => Promise<string | null>): Promise<VoteResult> {
  if (outcome.status === "refused") return { status: "none", reason: outcome.reason };
  if (isSuggestion(outcome)) {
    const { suggestion } = outcome;
    return { status: "suggested", squadDraftId: suggestion.suggestionId, swap: suggestionSwapLine(suggestion), sell: suggestion.sell, receive: suggestion.receive };
  }
  return { status: "already_open", squadDraftId: await draftIdOf(outcome.draft.proposalPda) };
}
