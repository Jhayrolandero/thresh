import type { PaymentCursor } from "./detect-payments";
import type { RuleStatuses } from "./detect-rule-changes";

/** What the watch loop remembers about a treasury between ticks. */
export type WatchState = {
  treasuryId: string;
  /** null until payments were read once (the baseline). */
  paymentCursor: PaymentCursor;
  ruleStatuses: RuleStatuses;
  /** When the last tick that read this treasury finished well. */
  lastTickAt: Date | null;
  lastError: string | null;
};
