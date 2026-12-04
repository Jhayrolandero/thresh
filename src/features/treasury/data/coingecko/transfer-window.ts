import type { Transfer } from "../../domain/transfer";
import type { CoinGeckoClient } from "./coingecko-client";

export const DEFAULT_MAX_TRANSFER_PAGES = 10;

export type TransferWindow = {
  transfers: Transfer[];
  pagesFetched: number;
  /** True when the page cap stopped us before CoinGecko ran out of pages. */
  truncated: boolean;
};

/**
 * Pages through every transfer in one window (at most 30 days), up to maxPages.
 * The cursor encodes from/to, so the same from/to go with every page.
 */
export async function fetchTransferWindow(
  client: Pick<CoinGeckoClient, "getWalletTransfers">,
  address: string,
  window: { from: number; to: number; maxPages?: number },
): Promise<TransferWindow> {
  const { from, to, maxPages = DEFAULT_MAX_TRANSFER_PAGES } = window;
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new RangeError("maxPages must be a positive integer");

  const transfers: Transfer[] = [];
  let cursor: string | undefined;
  let pagesFetched = 0;

  do {
    const page = await client.getWalletTransfers(address, { from, to, cursor });
    transfers.push(...page.transfers);
    pagesFetched += 1;
    cursor = page.nextCursor ?? undefined;
  } while (cursor && pagesFetched < maxPages);

  return { transfers, pagesFetched, truncated: Boolean(cursor) };
}
