import type { ProposalStatus } from "./vote-draft";

/** Where a vote Thresh drafted stands, in the words members use. "unknown": the chain could not be read, so only the stored draft is known. */
export const VOTE_STATES = ["open", "approved", "executed", "rejected", "cancelled", "unknown"] as const;
export type VoteState = (typeof VOTE_STATES)[number];

/** Squads' seven proposal statuses as the five states a member asks about; null (not read) is unknown. */
export function voteStateOf(status: ProposalStatus | null): VoteState {
  switch (status) {
    case "Draft":
    case "Active":
      return "open";
    case "Approved":
    case "Executing":
      return "approved";
    case "Executed":
      return "executed";
    case "Rejected":
      return "rejected";
    case "Cancelled":
      return "cancelled";
    default:
      return "unknown";
  }
}
