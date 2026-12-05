/**
 * A treasury's lease in the watch loop: free (nobody holds it), held (a tick is working on it,
 * lease_until is still ahead) or stuck (lease_until is in the past but the lease was never given
 * back, so the tick that took it died). A stuck lease is already claimable by the next tick; clearing
 * it only tidies the row.
 */
export type LeaseState = "free" | "held" | "stuck";

export function leaseState(leaseUntil: Date | null, nowMs: number): LeaseState {
  if (leaseUntil === null) return "free";
  return leaseUntil.getTime() < nowMs ? "stuck" : "held";
}

/** "Clear lease" is offered only for a stuck lease, never for one a live tick holds. */
export const canClearLease = (leaseUntil: Date | null, nowMs: number): boolean => leaseState(leaseUntil, nowMs) === "stuck";
