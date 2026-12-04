import { describe, expect, it } from "vitest";

import { createCoinGeckoClient } from "@/features/treasury/data/coingecko/coingecko-client";
import { getHoldingsSummary } from "@/features/treasury/data/coingecko/holdings-summary";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";

import { TEST_KEY, fakeFetch, fixture, json } from "./fake-fetch";

describe("getHoldingsSummary", () => {
  it("reduces the recorded Jito balances to count + total, one page, with the attribution", async () => {
    const fake = fakeFetch(() => json(fixture("wallet-balances-jito")));
    const client = createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch });
    const summary = await getHoldingsSummary(client, "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ");

    expect(summary).toEqual({
      address: "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ",
      holdingCount: 22,
      totalValueUsd: expect.closeTo(3338264.57438151, 4),
      attribution: COINGECKO_ATTRIBUTION,
    });
    expect(fake.calls).toHaveLength(1);
  });
});
