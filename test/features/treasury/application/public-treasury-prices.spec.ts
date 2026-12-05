import { describe, expect, it } from "vitest";

import { createPublicTreasuryPrices, PUBLIC_PRICES_TTL_MS } from "@/features/treasury/application/public-treasury-prices";
import type { HoldingsSummary } from "@/features/treasury/domain/holding";
import type { PublicTreasury } from "@/features/treasury/domain/public-treasuries";

const TREASURIES: PublicTreasury[] = [
  { id: "a", name: "A", initials: "AA", address: "addr-a", multisig: "ms-a" },
  { id: "b", name: "B", initials: "BB", address: "addr-b", multisig: "ms-b" },
];

function setup(failing: string[] = []) {
  let clock = 1_000;
  const calls: string[] = [];
  const getHoldings = async (address: string): Promise<HoldingsSummary> => {
    calls.push(address);
    if (failing.includes(address)) throw new Error("CoinGecko down");
    return { address, holdingCount: address === "addr-a" ? 3 : 5, totalValueUsd: clock, attribution: "Data by CoinGecko API" };
  };
  const read = createPublicTreasuryPrices({ treasuries: TREASURIES, getHoldings, now: () => clock });
  return { read, calls, advance: (ms: number) => (clock += ms) };
}

describe("public treasury prices", () => {
  it("reads each treasury live and says when (the fetch time)", async () => {
    const { read } = setup();
    expect(await read()).toEqual({
      asOf: 1_000,
      treasuries: [
        { address: "addr-a", holdingCount: 3, totalValueUsd: 1_000 },
        { address: "addr-b", holdingCount: 5, totalValueUsd: 1_000 },
      ],
    });
  });

  it("reuses a reading for five minutes, keeping its own fetch time", async () => {
    const { read, calls, advance } = setup();
    await read();
    advance(PUBLIC_PRICES_TTL_MS - 1);
    const again = await read();
    expect(calls).toEqual(["addr-a", "addr-b"]);
    expect(again.asOf).toBe(1_000);
    advance(2);
    const fresh = await read();
    expect(calls).toHaveLength(4);
    expect(fresh.asOf).toBe(1_000 + PUBLIC_PRICES_TTL_MS + 1);
  });

  it("a failed call gives a card with no numbers, is not cached, and does not break the other", async () => {
    const failing = ["addr-b"];
    const { read, calls } = setup(failing);
    const first = await read();
    expect(first.treasuries).toEqual([{ address: "addr-a", holdingCount: 3, totalValueUsd: 1_000 }, { address: "addr-b" }]);
    failing.length = 0;
    const second = await read();
    expect(second.treasuries[1]).toMatchObject({ holdingCount: 5 });
    expect(calls).toEqual(["addr-a", "addr-b", "addr-b"]);
  });

  it("with nothing readable: no numbers and no time", async () => {
    const { read } = setup(["addr-a", "addr-b"]);
    expect(await read()).toEqual({ asOf: null, treasuries: [{ address: "addr-a" }, { address: "addr-b" }] });
  });

  it("a missing key (a synchronous throw) is a failed call too", async () => {
    const read = createPublicTreasuryPrices({
      treasuries: TREASURIES,
      getHoldings: () => {
        throw new Error("COIN_GECKO_KEY is not set");
      },
    });
    expect((await read()).asOf).toBeNull();
  });

  it("visits at the same moment share one call per treasury", async () => {
    const { read, calls } = setup();
    await Promise.all([read(), read(), read()]);
    expect(calls).toEqual(["addr-a", "addr-b"]);
  });
});
