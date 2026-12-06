/**
 * One transfer as Helius reports it (getTransfersByAddress), cut down to what history needs. A transaction
 * can have several legs (a token deposit plus the SOL for the token account, or both sides of a swap).
 */
export type TransferLeg = {
  signature: string;
  /** Unix seconds. */
  blockTime: number;
  from: string | null;
  to: string | null;
  mint: string;
  /** Integer amount in the token's smallest unit, as a string (can exceed 2^53). */
  rawAmount: string;
  decimals: number;
};
