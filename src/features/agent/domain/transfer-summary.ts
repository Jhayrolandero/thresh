import type { Transfer } from "@/features/treasury/domain/transfer";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

/** Latest transfers shown to the model: a few rows plus the totals. */
export const LATEST_TRANSFERS = 8;

/**
 * The 30-day transfers of a treasury as the model sees them: counts by direction and the latest few,
 * newest first. CoinGecko lists SPL token transfers only and the read is capped in pages, so the
 * note says both: "no payments" would otherwise read as proof.
 */
export function summarizeTransfers(transfers: readonly Transfer[], { truncated }: { truncated: boolean }) {
  const newestFirst = [...transfers].sort((a, b) => Date.parse(b.blockTimestamp) - Date.parse(a.blockTimestamp) || b.blockNumber - a.blockNumber);
  return {
    windowDays: 30,
    count: transfers.length,
    in: transfers.filter((t) => t.direction === "in").length,
    out: transfers.filter((t) => t.direction === "out").length,
    truncated,
    latest: newestFirst.slice(0, LATEST_TRANSFERS).map((t) => ({
      direction: t.direction,
      token: t.symbol ?? t.name ?? "unknown token",
      amount: t.amount,
      date: t.blockTimestamp.slice(0, 10),
      counterparty: shortenAddress(t.direction === "in" ? t.fromAddress : t.toAddress),
    })),
    note:
      "SPL token transfers only: CoinGecko does not return native SOL transfers, so SOL payments are not listed. Amounts are in tokens, with no dollar value." +
      (truncated ? " The window held more transfers than were read: the counts are a minimum." : ""),
  };
}
