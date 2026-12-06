import type { VoteAction } from "./vote-rights";

/** Shown for a swap whose execute fails its simulation: its frozen Jupiter route no longer matches the pools (brief, 2026-12-06). */
export const STALE_ROUTE_LINE = "This swap's route is out of date (the price moved), so it can't execute. Cancel the proposal, then draft a new vote.";
/** Shown for any other simulation failure. */
export const WOULD_FAIL_LINE = "This would fail on chain right now, so it can't be signed.";

export type ReviewPlan = {
  /** One plain sentence leading the review when the simulation failed (the raw error goes under "Technical details"); null when it passed. */
  lead: string | null;
  /** "Sign with wallet" only for a transaction that simulates; a failing one is never offered to the wallet. */
  canSign: boolean;
  /** Offer "Cancel proposal" as the next step: a failed simulation of anything but the cancel itself, when this member may cancel. */
  offerCancel: boolean;
};

/** What the review step shows, from the action, the draft and its simulation. Pure. */
export function planReview(input: { action: VoteAction; isSwap: boolean; simulationOk: boolean; cancelAllowed: boolean }): ReviewPlan {
  if (input.simulationOk) return { lead: null, canSign: true, offerCancel: false };
  const stale = input.action === "execute" && input.isSwap;
  return { lead: stale ? STALE_ROUTE_LINE : WOULD_FAIL_LINE, canSign: false, offerCancel: input.action !== "cancel" && input.cancelAllowed };
}
