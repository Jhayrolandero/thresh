/**
 * What rules are checked against: plain data read from the same sources as the
 * dashboard (CoinGecko wallet balances and transfers, price history). Each part
 * is either there or "unknown" with a reason a member can read, never a guess.
 */
export type Section<T> = { status: "ok"; data: T } | { status: "unknown"; reason: string };

export type SnapshotCoin = {
  /** Upper-case ticker (a token with no symbol keeps its short address). */
  symbol: string;
  valueUsd: number;
  /** Price of one unit in USD, from the same read as valueUsd; null when unpriced (and on devnet, whose coins have no real price). */
  priceUsd: number | null;
  /** Two or more held mints with a balance share this ticker, priced or not: no one price speaks for it, so priceUsd is null and a price level can't read it. */
  tickerShared?: true;
  /** Share of the treasury's total value, in percent. */
  sharePct: number;
  stable: boolean;
  change24hPct: number | null;
};

export type SnapshotHoldings = {
  totalValueUsd: number;
  /** Coins the wallet holds, priced or not (what the dashboard counts). */
  holdingCount: number;
  stableValueUsd: number;
  stableSharePct: number;
  /** The whole treasury's 24h change; null when no coin has one. */
  change24hPct: number | null;
  /** Priced coins, largest first; one entry per ticker. */
  coins: SnapshotCoin[];
};

export type SnapshotHistory = {
  /** Today's holdings valued 7 days ago vs now; null when no coin has a long enough history. */
  change7dPct: number | null;
  /** 7-day price change per ticker, for the coins whose history was read. */
  coinChange7dPct: Record<string, number>;
};

export type SnapshotPayment = {
  /** ISO 8601 UTC. */
  at: string;
  /** Upper-case ticker of the token paid. */
  token: string;
  /** At today's price; null when the token has no price. */
  amountUsd: number | null;
  toAddress: string;
  /** True when no earlier payment in the 30-day window went there; null when the window was cut short. */
  toNewAddress: boolean | null;
};

export type SnapshotPayments = { items: SnapshotPayment[]; complete: boolean };

export type RuleSnapshot = {
  /** Unix milliseconds: when the sources were read. */
  fetchedAt: number;
  holdings: Section<SnapshotHoldings>;
  history: Section<SnapshotHistory>;
  /**
   * Payments out in the last 24 hours, newest first. complete: false when the
   * transfers read (capped) do not reach back 24 hours, so some payments in
   * that day were not read.
   */
  payments: Section<SnapshotPayments>;
};

/** Why a price can't be read for a ticker two or more held tokens share, priced or not (never pick one by size). */
export const sharedTickerReason = (coin: string): string =>
  `Two or more tokens held here are called ${coin} (one may be a lookalike), so Thresh can't tell which price to check.`;

export const known = <T,>(data: T): Section<T> => ({ status: "ok", data });
export const unknown = (reason: string): Section<never> => ({ status: "unknown", reason });
