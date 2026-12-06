/** What Helius says about one project's credits for the current cycle (its Admin API usage reply). */
export type HeliusUsage = {
  plan: string;
  creditsRemaining: number;
  creditsLimit: number;
  creditsUsed: number;
  /** Enhanced API credits this cycle: what the History tab's transfers draw on. */
  enhancedApiCredits: number;
  /** The cycle's first and last day (YYYY-MM-DD), or null when Helius gives none. */
  cycle: { start: string; end: string } | null;
  /** Prepaid credits left; null when there are none. */
  prepaidRemaining: number | null;
};
