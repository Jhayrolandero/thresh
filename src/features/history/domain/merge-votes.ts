import type { VoteEntry } from "./vote-rows";

/** Votes already on screen plus a page's: a draft id counts once, so a vote can't be listed twice (or share a React key). */
export function mergeVotes(current: VoteEntry[], incoming: VoteEntry[]): VoteEntry[] {
  const seen = new Set(current.map((v) => v.draftId));
  const added = incoming.filter((v) => !seen.has(v.draftId) && seen.add(v.draftId));
  return [...current, ...added];
}
