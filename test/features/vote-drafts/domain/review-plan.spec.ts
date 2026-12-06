import { describe, expect, it } from "vitest";

import { STALE_ROUTE_LINE, WOULD_FAIL_LINE, planReview } from "@/features/vote-drafts/domain/review-plan";

describe("planReview", () => {
  it("a simulation that passes: no lead sentence, signing offered, no cancel", () => {
    expect(planReview({ action: "execute", isSwap: true, simulationOk: true, cancelAllowed: true })).toEqual({ lead: null, canSign: true, offerCancel: false });
  });

  it("a swap whose execute fails says the route is stale and points to Cancel proposal; no signing", () => {
    const plan = planReview({ action: "execute", isSwap: true, simulationOk: false, cancelAllowed: true });
    expect(plan).toEqual({ lead: STALE_ROUTE_LINE, canSign: false, offerCancel: true });
    expect(STALE_ROUTE_LINE).toBe("This swap's route is out of date (the price moved), so it can't execute. Cancel the proposal, then draft a new vote.");
  });

  it("the stale-route text is only for a swap's execute: a memo-only or devnet execute, or any other action, gets the plain line", () => {
    expect(planReview({ action: "execute", isSwap: false, simulationOk: false, cancelAllowed: true }).lead).toBe(WOULD_FAIL_LINE);
    for (const action of ["approve", "reject", "cancel"] as const) expect(planReview({ action, isSwap: true, simulationOk: false, cancelAllowed: true }).lead, action).toBe(WOULD_FAIL_LINE);
    expect(WOULD_FAIL_LINE).toBe("This would fail on chain right now, so it can't be signed.");
  });

  it("without the right to cancel, or when the cancel itself fails, there is no Cancel proposal button", () => {
    expect(planReview({ action: "execute", isSwap: true, simulationOk: false, cancelAllowed: false }).offerCancel).toBe(false);
    expect(planReview({ action: "cancel", isSwap: true, simulationOk: false, cancelAllowed: true })).toMatchObject({ canSign: false, offerCancel: false });
  });
});
