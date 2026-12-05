import { describe, expect, it } from "vitest";

import { readChatContext, type ContextReaders } from "@/features/agent/application/side-chat-context";

const TARGET = { address: "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW", network: "mainnet" as const };
const OTHER = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const NOW = Date.UTC(2026, 11, 5, 12);
const HOUR = 3_600_000;

const readers = (over: Partial<ContextReaders> = {}): ContextReaders => ({
  holdings: async () => ({ totalValueUsd: 55_000, holdings: [{ symbol: "SOL", valueUsd: 30_000 }, { symbol: "USDC", valueUsd: 25_000 }] }),
  rules: async () => [
    { id: "r-1", text: "No coin above 40%", status: "broken" },
    { id: "r-2", text: "Keep 30% in stablecoins", status: "ok" },
    { id: "r-3", text: "No new address over $2,500", status: "broken" },
  ],
  alerts: async () => [{ createdAt: NOW - HOUR }, { createdAt: NOW - 2 * HOUR }, { createdAt: NOW - 48 * HOUR }],
  transfers: async () => [{ direction: "out", fromAddress: TARGET.address, toAddress: OTHER, blockTimestamp: "2026-12-04T00:00:00Z" }],
  ...over,
});

describe("readChatContext", () => {
  it("reads the numbers the page shows and the lists the @ menu offers", async () => {
    expect(await readChatContext(readers(), TARGET, NOW)).toEqual({
      context: { totalValueUsd: 55_000, brokenRules: 2, newAlerts: 2 },
      mentions: {
        coins: [expect.objectContaining({ token: "@SOL" }), expect.objectContaining({ token: "@USDC" })],
        rules: [expect.objectContaining({ ref: "r-1" }), expect.objectContaining({ ref: "r-2" }), expect.objectContaining({ ref: "r-3" })],
        addresses: [expect.objectContaining({ ref: OTHER })],
      },
    });
  });

  it("a read that fails is null and empty, never a guess; the others still come through", async () => {
    const fail = async () => {
      throw new Error("down");
    };
    const view = await readChatContext(readers({ holdings: fail, alerts: fail }), TARGET, NOW);
    expect(view.context).toEqual({ totalValueUsd: null, brokenRules: 2, newAlerts: null });
    expect(view.mentions.coins).toEqual([]);
    expect(view.mentions.rules).toHaveLength(3);
  });

  it("a treasury that is not watched (null rules and alerts) has no counts and no rules; devnet has no addresses", async () => {
    const view = await readChatContext(readers({ rules: async () => null, alerts: async () => null, transfers: async () => null }), { ...TARGET, network: "devnet" }, NOW);
    expect(view.context).toEqual({ totalValueUsd: 55_000, brokenRules: null, newAlerts: null });
    expect(view.mentions).toMatchObject({ rules: [], addresses: [] });
  });

  it("a read that takes too long is given up on", async () => {
    const slow = () => new Promise<never>(() => {});
    const view = await readChatContext(readers({ holdings: slow }), TARGET, NOW, 20);
    expect(view.context.totalValueUsd).toBeNull();
    expect(view.context.brokenRules).toBe(2);
  });
});
