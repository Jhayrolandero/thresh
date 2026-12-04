import type { Holding } from "@/features/treasury/domain/holding";

let seq = 0;
/** A holding with the fields a test cares about; the rest are neutral. */
export function holding(over: Partial<Holding> & { valueUsd: number | null }): Holding {
  seq += 1;
  return {
    network: "solana",
    tokenAddress: `mint${seq}`,
    tokenType: "spl",
    name: null,
    symbol: `T${seq}`,
    decimals: 6,
    coingeckoCoinId: null,
    balanceRaw: "0",
    balance: 0,
    priceUsd: null,
    priceChange24hPct: null,
    totalReserveUsd: null,
    ...over,
  };
}
