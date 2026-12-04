/** One token a wallet holds, as reported by CoinGecko wallet balances. */
export type Holding = {
  network: string;
  tokenAddress: string;
  /** "native" for SOL, "spl" for tokens; kept open in case CoinGecko adds kinds. */
  tokenType: string;
  name: string | null;
  symbol: string | null;
  decimals: number;
  coingeckoCoinId: string | null;
  /** Integer amount in the token's smallest unit, kept as a string (can exceed 2^53). */
  balanceRaw: string;
  balance: number;
  /** null when CoinGecko has no price for the token; never defaulted to 0. */
  priceUsd: number | null;
  valueUsd: number | null;
  priceChange24hPct: number | null;
  /** Total liquidity CoinGecko sees for the token across pools. */
  totalReserveUsd: number | null;
};

export type WalletBalances = {
  walletAddress: string;
  totalValueUsd: number;
  /** Holdings CoinGecko counts for the wallet; holdings.length is lower only when truncated. */
  holdingCount: number;
  holdings: Holding[];
  pagesFetched: number;
  /** True when we hold fewer holdings than holdingCount (the page cap stopped us). */
  truncated: boolean;
};

/** Wallet balances reduced to what onboarding shows: count and total, with the attribution to display. */
export type HoldingsSummary = {
  address: string;
  /** Holdings CoinGecko counts for the whole wallet. */
  holdingCount: number;
  totalValueUsd: number;
  attribution: string;
};
