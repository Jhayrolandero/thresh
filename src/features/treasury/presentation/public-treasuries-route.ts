import { connection } from "next/server";

import { createPublicTreasuryPrices, type PublicTreasuriesResponse } from "../application/public-treasury-prices";
import { readServerHoldings } from "../data/coingecko/server-holdings";
import { PUBLIC_TREASURIES } from "../domain/public-treasuries";

const readPrices = createPublicTreasuryPrices({ treasuries: PUBLIC_TREASURIES, getHoldings: readServerHoldings });

export async function handlePublicTreasuriesRequest(): Promise<Response> {
  // Live data, read at request time: never prerendered at build.
  await connection();
  const prices = await readPrices();
  const body: PublicTreasuriesResponse = { ...prices, asOf: prices.asOf === null ? null : new Date(prices.asOf).toISOString() };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
