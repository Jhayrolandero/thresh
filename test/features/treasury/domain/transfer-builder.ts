import type { Transfer } from "@/features/treasury/domain/transfer";

/** A transfer with the fields a test cares about; the rest are neutral. */
export const transfer = (over: Partial<Transfer>): Transfer => ({
  id: "t",
  txHash: "hash",
  blockNumber: 1,
  blockTimestamp: "2026-12-01T00:00:00Z",
  direction: "out",
  tokenAddress: "mintA",
  name: null,
  symbol: "A",
  decimals: 6,
  amountRaw: "0",
  amount: 1,
  fromAddress: "from",
  toAddress: "to",
  ...over,
});
