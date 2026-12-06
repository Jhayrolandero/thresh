import { mergeVotes } from "./merge-votes";
import type { TransferLeg } from "./transfer-leg";
import type { VoteEntry } from "./vote-rows";

/** What the History tab has after one or more pages: every leg and vote so far, and where the next page starts. */
export type HistorySoFar = {
  legs: TransferLeg[];
  votes: VoteEntry[];
  /** The transaction not shown yet because the next page may hold more of its legs; null when nothing is held. */
  heldSignature: string | null;
  nextCursor: string | null;
  windowStartMs: number | null;
};

export const NO_HISTORY: HistorySoFar = { legs: [], votes: [], heldSignature: null, nextCursor: null, windowStartMs: null };

/**
 * Adds a page (the first one, or "Load older") to what is on screen. Rows are rebuilt from all the legs, so a
 * transaction held back on one page shows whole once the page with the rest of its legs arrives.
 */
export function addHistoryPage(soFar: HistorySoFar, page: HistorySoFar): HistorySoFar {
  // A page with no Helius rows names no last transaction, so the one already held may still go on: keep holding it.
  const heldSignature = page.nextCursor === null ? null : (page.heldSignature ?? soFar.heldSignature);
  return {
    legs: [...soFar.legs, ...page.legs],
    votes: mergeVotes(soFar.votes, page.votes),
    heldSignature,
    nextCursor: page.nextCursor,
    windowStartMs: page.windowStartMs,
  };
}

/** The legs to build rows from: all but the held-back transaction's, which may still be missing some. */
export const shownLegs = (soFar: HistorySoFar): TransferLeg[] => (soFar.heldSignature === null ? soFar.legs : soFar.legs.filter((l) => l.signature !== soFar.heldSignature));
