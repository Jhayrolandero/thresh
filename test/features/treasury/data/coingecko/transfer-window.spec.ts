import { describe, expect, it } from "vitest";

import type { TransferPage, TransferQuery } from "@/features/treasury/data/coingecko/coingecko-client";
import { fetchTransferWindow } from "@/features/treasury/data/coingecko/transfer-window";
import type { Transfer } from "@/features/treasury/domain/transfer";

const ADDRESS = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const from = 1793858344;
const to = from + 29 * 86400;

function transfer(id: string): Transfer {
  return {
    id,
    txHash: `tx-${id}`,
    blockNumber: 1,
    blockTimestamp: "2026-12-01T00:00:00Z",
    direction: "out",
    tokenAddress: "token",
    name: null,
    symbol: null,
    decimals: 6,
    amountRaw: "1000000",
    amount: 1,
    fromAddress: ADDRESS,
    toAddress: "other",
  };
}

/** Serves pages in order; each page's cursor points at the next. */
function pagedClient(pageCount: number) {
  const queries: TransferQuery[] = [];
  return {
    queries,
    client: {
      async getWalletTransfers(_address: string, query: TransferQuery): Promise<TransferPage> {
        queries.push(query);
        const index = query.cursor ? Number(query.cursor) : 0;
        const next = index + 1 < pageCount ? String(index + 1) : null;
        return { transfers: [transfer(`p${index}`)], nextCursor: next };
      },
    },
  };
}

describe("fetchTransferWindow", () => {
  it("follows next_cursor to the end with the same from/to on every page", async () => {
    const { client, queries } = pagedClient(3);
    const result = await fetchTransferWindow(client, ADDRESS, { from, to });

    expect(result.transfers.map((t) => t.id)).toEqual(["p0", "p1", "p2"]);
    expect(result.pagesFetched).toBe(3);
    expect(result.truncated).toBe(false);
    expect(queries).toEqual([
      { from, to, cursor: undefined },
      { from, to, cursor: "1" },
      { from, to, cursor: "2" },
    ]);
  });

  it("stops at the page cap and says it was truncated", async () => {
    const { client, queries } = pagedClient(5);
    const result = await fetchTransferWindow(client, ADDRESS, { from, to, maxPages: 2 });
    expect(queries).toHaveLength(2);
    expect(result.transfers).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it("is not truncated when the last allowed page is the last page", async () => {
    const { client } = pagedClient(2);
    const result = await fetchTransferWindow(client, ADDRESS, { from, to, maxPages: 2 });
    expect(result.truncated).toBe(false);
  });

  it("rejects a non-positive page cap", async () => {
    const { client } = pagedClient(1);
    await expect(fetchTransferWindow(client, ADDRESS, { from, to, maxPages: 0 })).rejects.toBeInstanceOf(RangeError);
  });
});
