import type { PriceByToken } from "./money-flow";
import type { Transfer } from "./transfer";

export type PaymentOut = {
  /** The transfer's own id: one transaction can carry several transfers. */
  transferId: string;
  txHash: string;
  /** ISO 8601 UTC. */
  at: string;
  amount: number;
  symbol: string | null;
  tokenAddress: string;
  toAddress: string;
  /** At today's price; null when the token has no price. */
  valueUsd: number | null;
  /**
   * True when no earlier payment in the window went to this address. Null
   * when we cannot tell: the window was cut short, so an older payment may exist.
   */
  firstToAddress: boolean | null;
};

type Window = { complete: boolean };

/**
 * The latest payments out, newest first, each flagged when it is the first
 * payment to that address in the window. The flag only holds when the window
 * holds every transfer (complete); otherwise it is null.
 */
export function latestPaymentsOut(
  transfers: Transfer[],
  prices: PriceByToken,
  { complete }: Window,
  limit: number,
): PaymentOut[] {
  const outs = transfers
    .filter((t) => t.direction === "out")
    .sort(
      (a, b) =>
        Date.parse(a.blockTimestamp) - Date.parse(b.blockTimestamp) || a.blockNumber - b.blockNumber || a.id.localeCompare(b.id),
    );

  const seen = new Set<string>();
  const payments = outs.map((t): PaymentOut => {
    const first = !seen.has(t.toAddress);
    seen.add(t.toAddress);
    const price = prices.get(t.tokenAddress);
    return {
      transferId: t.id,
      txHash: t.txHash,
      at: t.blockTimestamp,
      amount: t.amount,
      symbol: t.symbol,
      tokenAddress: t.tokenAddress,
      toAddress: t.toAddress,
      valueUsd: price === undefined ? null : t.amount * price,
      firstToAddress: complete ? first : null,
    };
  });
  return payments.slice(-limit).reverse();
}
