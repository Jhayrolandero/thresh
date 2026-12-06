import type { RuleSnapshot, SnapshotCoin, SnapshotPayment } from "@/features/rules/domain/snapshot";

/** A coin with the fields a test cares about. */
export const coin = (over: Partial<SnapshotCoin> & { symbol: string; sharePct: number }): SnapshotCoin => ({
  valueUsd: over.sharePct * 100,
  priceUsd: null,
  stable: false,
  change24hPct: null,
  ...over,
});

export const payment = (over: Partial<SnapshotPayment>): SnapshotPayment => ({
  at: "2026-12-04T00:00:00Z",
  token: "USDC",
  amountUsd: 100,
  toAddress: "addr",
  toNewAddress: false,
  ...over,
});

/** A snapshot of a $10,000 treasury holding these coins (shares should add to 100), with these payments. */
export function snapshot({
  coins = [],
  payments = [],
  paymentsComplete = true,
  change24hPct = null,
  history,
}: {
  coins?: SnapshotCoin[];
  payments?: SnapshotPayment[] | string;
  /** false: the transfers read did not reach back 24 hours. */
  paymentsComplete?: boolean;
  change24hPct?: number | null;
  history?: { change7dPct: number | null; coinChange7dPct: Record<string, number> } | string;
}): RuleSnapshot {
  const stable = coins.filter((c) => c.stable).reduce((s, c) => s + c.sharePct, 0);
  return {
    fetchedAt: Date.parse("2026-12-04T12:00:00Z"),
    holdings: {
      status: "ok",
      data: { totalValueUsd: coins.length ? 10_000 : 0, holdingCount: coins.length, stableValueUsd: stable * 100, stableSharePct: stable, change24hPct, coins },
    },
    history:
      history === undefined
        ? { status: "unknown", reason: "No 7-day price history was read for this check." }
        : typeof history === "string"
          ? { status: "unknown", reason: history }
          : { status: "ok", data: history },
    payments: typeof payments === "string" ? { status: "unknown", reason: payments } : { status: "ok", data: { items: payments, complete: paymentsComplete } },
  };
}
