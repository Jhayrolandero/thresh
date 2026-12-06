/** What CoinGecko says about the API key in use: its plan and how much of the month's calls are used. */
export type KeyInfo = {
  plan: string;
  /** Requests per minute the key may make. */
  ratePerMinute: number;
  /** Calls the plan includes each month. */
  monthlyCredit: number;
  /** Calls made this month. */
  callsThisMonth: number;
  /** Calls left this month (CoinGecko's current_remaining_monthly_calls). */
  remainingThisMonth: number;
};
