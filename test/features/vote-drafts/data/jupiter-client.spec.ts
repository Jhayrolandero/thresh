import { describe, expect, it } from "vitest";

import { JUPITER_SWAP_API, JupiterError, createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";

import { CHECK_VAULT, RECORDED_ALT_KEY, fakeJupiter } from "../jupiter-fixtures";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const request = { inputMint: SOL, outputMint: USDC, amount: BigInt(9_000_000), slippageBps: 100 };

describe("Jupiter client (recorded answers, 2026-12-04)", () => {
  it("asks the lite host for a quote and reads the minimum out and the impact in percent", async () => {
    const fake = fakeJupiter("ok");
    const quote = await createJupiterClient({ fetch: fake.fetch }).quote(request);
    expect(fake.calls[0].url.href.startsWith(`${JUPITER_SWAP_API}/quote?`)).toBe(true);
    expect(Object.fromEntries(fake.calls[0].url.searchParams)).toEqual({ inputMint: SOL, outputMint: USDC, amount: "9000000", slippageBps: "100" });
    expect(quote).toMatchObject({ inAmount: BigInt(9_000_000), outAmount: BigInt(594_010), minOutAmount: BigInt(588_070), slippageBps: 100, priceImpactPct: 0, route: ["Meteora DLMM"] });
  });

  it("sends the route limits only when set", async () => {
    const fake = fakeJupiter("ok");
    await createJupiterClient({ fetch: fake.fetch }).quote({ ...request, limits: { maxAccounts: 20, onlyDirectRoutes: true } });
    expect(fake.calls[0].url.searchParams.get("maxAccounts")).toBe("20");
    expect(fake.calls[0].url.searchParams.get("onlyDirectRoutes")).toBe("true");
  });

  it("reads Jupiter's impact as a fraction: the recorded large quote is 4.42%", async () => {
    const quote = await createJupiterClient({ fetch: fakeJupiter("high_impact").fetch }).quote(request);
    expect(quote.priceImpactPct).toBeCloseTo(4.42, 2);
  });

  it("a refused quote throws Jupiter's own words", async () => {
    const quote = createJupiterClient({ fetch: fakeJupiter("error").fetch }).quote(request);
    await expect(quote).rejects.toThrow(JupiterError);
    await expect(createJupiterClient({ fetch: fakeJupiter("error").fetch }).quote(request)).rejects.toThrow("Input and output mints are not allowed to be equal");
  });

  it("an unreachable Jupiter throws a JupiterError with no host in it", async () => {
    const client = createJupiterClient({ fetch: async () => Promise.reject(new Error("getaddrinfo ENOTFOUND lite-api.jup.ag")) });
    await expect(client.quote(request)).rejects.toThrow("Jupiter did not answer");
  });

  it("asks for the vault's swap instructions, wrapping SOL, and keeps setup, swap, cleanup and the lookup tables", async () => {
    const fake = fakeJupiter("ok");
    const client = createJupiterClient({ fetch: fake.fetch });
    const quote = await client.quote(request);
    const instructions = await client.swapInstructions(quote, CHECK_VAULT);
    expect(fake.calls[1].body).toMatchObject({ userPublicKey: CHECK_VAULT, wrapAndUnwrapSol: true, quoteResponse: { inAmount: "9000000" } });
    expect(instructions.setup.length).toBeGreaterThan(0);
    expect(instructions.swap.programId).toBe("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
    expect(instructions.cleanup).not.toBeNull();
    expect(instructions.other).toEqual([]);
    expect(instructions.lookupTables).toEqual([RECORDED_ALT_KEY]);
  });
});
