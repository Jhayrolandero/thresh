export type TransferDirection = "in" | "out";

/**
 * A token transfer in or out of a wallet. CoinGecko does not return native SOL
 * transfers, so these are SPL token transfers only.
 */
export type Transfer = {
  id: string;
  txHash: string;
  blockNumber: number;
  /** ISO 8601 UTC, as CoinGecko reports it. */
  blockTimestamp: string;
  direction: TransferDirection;
  tokenAddress: string;
  name: string | null;
  symbol: string | null;
  decimals: number;
  /** Integer amount in the token's smallest unit, kept as a string (can exceed 2^53). */
  amountRaw: string;
  amount: number;
  fromAddress: string;
  toAddress: string;
};
