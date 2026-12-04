import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { NATIVE_SOL_ADDRESS, WRAPPED_SOL_MINT } from "@/features/treasury/domain/coin-mints";
import { ROUTE_LADDER, planMainnetVote, type SwapVoteDeps } from "@/features/vote-drafts/application/swap-vote";
import { createJupiterClient, type RouteLimits } from "@/features/vote-drafts/data/jupiter-client";
import { fitsExecution, fitsOneTransaction, type Simulation } from "@/features/vote-drafts/data/squads-chain";
import type { BrokenRuleInput } from "@/features/vote-drafts/domain/broken-rule";
import { isSwapMemo } from "@/features/vote-drafts/domain/draft-memo";
import { USDC, type HoldingsView } from "@/features/vote-drafts/domain/swap-plan";

import { CHECK_MULTISIG, CHECK_VAULT, fakeJupiter, recordedAlt, type QuoteAnswer } from "../jupiter-fixtures";

const NOW = Date.parse("2026-12-04T14:07:31Z");
/** The check vault as read on 2026-12-04: about 0.015 SOL and 0.25 USDC, 20.1% in stablecoins. */
const HOLDINGS: HoldingsView = {
  totalValueUsd: 1.24,
  positions: [
    { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: BigInt(15_000_000), valueUsd: 0.99, stable: false },
    { mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: BigInt(250_000), valueUsd: 0.25, stable: true },
  ],
};
const RULE: BrokenRuleInput = { ruleId: "r", ruleText: "Keep at least 30% in stablecoins", now: "20.1%", shareCap: null, stableFloor: { sharePct: 20.1, minPct: 30 } };
const ok: Simulation = { ok: true, error: null, logs: [], unitsConsumed: 100_000 };
const failed6001: Simulation = { ok: false, error: '{"InstructionError":[3,{"Custom":6001}]}', logs: [], unitsConsumed: null };

function setup(options: { quotes?: QuoteAnswer | QuoteAnswer[]; held?: bigint; simulations?: Simulation[]; scale?: boolean } = {}) {
  const jupiter = fakeJupiter(options.quotes ?? "ok", { scale: options.scale });
  const simulations = [...(options.simulations ?? [])];
  const deps: SwapVoteDeps = {
    jupiter: createJupiterClient({ fetch: jupiter.fetch }),
    reader: { tokenBalance: vi.fn(async () => options.held ?? BigInt(15_000_000)), lookupTables: vi.fn(async () => [recordedAlt()]) },
    simulateVault: vi.fn(async () => simulations.shift() ?? ok),
    now: () => NOW,
  };
  const quoteCalls = () => jupiter.calls.filter((c) => c.url.pathname.endsWith("/quote"));
  return { deps, quoteCalls };
}

/** Synthetic: the recorded swap with extra (non-signer) accounts, on the rungs chosen by when. */
function oversized(deps: SwapVoteDeps, extraAccounts: number, when: (limits: RouteLimits) => boolean) {
  const real = deps.jupiter;
  const extra = Array.from({ length: extraAccounts }, () => ({ pubkey: Keypair.generate().publicKey.toBase58(), isSigner: false, isWritable: false }));
  let limits: RouteLimits = {};
  deps.jupiter = {
    quote: (request) => ((limits = request.limits ?? {}), real.quote(request)),
    swapInstructions: async (quote, user) => {
      const instructions = await real.swapInstructions(quote, user);
      return when(limits) ? { ...instructions, swap: { ...instructions.swap, accounts: [...instructions.swap.accounts, ...extra] } } : instructions;
    },
  };
}

const ctx = (extra: Partial<Parameters<typeof planMainnetVote>[1]> = {}) => ({ multisig: CHECK_MULTISIG, vault: CHECK_VAULT, vaultIndex: 0, rule: RULE, holdings: HOLDINGS, ...extra });

describe("planMainnetVote (recorded Jupiter answers, 2026-12-04)", () => {
  it("a broken stablecoin minimum: a swap of SOL for USDC inside the vault, on Jupiter's best route, in one transaction", async () => {
    const { deps, quoteCalls } = setup();
    const vote = await planMainnetVote(deps, ctx());

    expect(vote.action).toBe("swap");
    expect(quoteCalls()).toHaveLength(1);
    const asked = Object.fromEntries(quoteCalls()[0].url.searchParams);
    expect(asked).toMatchObject({ inputMint: WRAPPED_SOL_MINT, outputMint: USDC.mint, slippageBps: "100" });
    expect(asked.maxAccounts).toBeUndefined();
    if (vote.plan.action.kind !== "swap") throw new Error("expected a swap");
    // setup (create the vault's token accounts, wrap SOL), the swap, cleanup (unwrap): no compute budget instructions.
    expect(vote.plan.action.instructions.map((ix) => ix.programId)).toEqual([
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      "11111111111111111111111111111111",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    ]);
    expect(vote.plan.action.lookupTables.map((t) => t.key)).toEqual([recordedAlt().key]);
    expect(vote.swap).toMatchObject({ receive: "0.59401 USDC", minimumReceive: "0.58807 USDC", slippageBps: 100, priceImpactPct: 0, capped: false, sizing: "direct", quotedAt: NOW });
    expect(vote.plan.memo).toMatch(/^Thresh draft: Keep at least 30% in stablecoins broke: 20\.1%\. Sells [\d.]+ SOL for ~0\.59401 USDC \(Jupiter quote 2026-12-04 14:07 UTC\)\.$/);
    expect(isSwapMemo(vote.plan.memo)).toBe(true);
    expect(vote.plan.buffered).toBeFalsy();
    expect(fitsOneTransaction({ ...vote.plan, transactionIndex: 2 })).toBe(true);
  });

  it("a route at CoinGecko's price needs no second quote", async () => {
    const { deps, quoteCalls } = setup({ scale: true });
    const fair: HoldingsView = { totalValueUsd: 1.229, positions: [{ ...HOLDINGS.positions[0], valueUsd: 0.979 }, HOLDINGS.positions[1]] };
    await planMainnetVote(deps, ctx({ holdings: fair }));
    expect(quoteCalls()).toHaveLength(1);
  });

  it("sells no more than 90% of what the vault holds on chain now", async () => {
    const { deps } = setup({ held: BigInt(1_000_000) });
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.swap).toMatchObject({ sell: "0.0009 SOL", capped: true });
  });

  it("CoinGecko's price above the route's: the sale is sized again at the route's price, with one more quote (synthetic: the recorded price scaled to each amount)", async () => {
    const { deps, quoteCalls } = setup({ held: BigInt(30_000_000), scale: true });
    // CoinGecko at $80 a SOL; the recorded route pays about $65.
    const pricey: HoldingsView = { totalValueUsd: 1.45, positions: [{ ...HOLDINGS.positions[0], valueUsd: 1.2 }, HOLDINGS.positions[1]] };
    const vote = await planMainnetVote(deps, ctx({ holdings: pricey }));
    expect(vote.action).toBe("swap");
    expect(quoteCalls()).toHaveLength(2);
    const [first, second] = quoteCalls().map((c) => BigInt(c.url.searchParams.get("amount")!));
    expect(second).toBeGreaterThan(first);
    expect(vote.swap?.sell).toBe(`${Number(second) / 1e9} SOL`);
    // At the route's minimum output the stablecoin share reaches the 30% minimum.
    expect(vote.swap?.projected?.minimum).toBeGreaterThanOrEqual(30);
  });

  it("nothing on chain to sell: memo-only, saying so", async () => {
    const { deps, quoteCalls } = setup({ held: BigInt(0) });
    const vote = await planMainnetVote(deps, ctx());
    expect(vote).toMatchObject({ action: "memo", swap: null, plan: { action: { kind: "memo" } } });
    expect(vote.plan.memo).toContain("No swap attached: the vault holds no SOL on chain now.");
    expect(quoteCalls()).toHaveLength(0);
  });

  it("price impact over 3% on every route: memo-only with the reason", async () => {
    const { deps, quoteCalls } = setup({ quotes: "high_impact" });
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("memo");
    expect(vote.plan.memo).toContain("Suggested: sell about $0.12 of SOL for USDC to reach 30% in stablecoins. No swap attached: Jupiter's price impact is 4.42%, over the 3% limit.");
    expect(quoteCalls()).toHaveLength(ROUTE_LADDER.length);
  });

  it("a quote Jupiter refuses: memo-only, in Jupiter's words", async () => {
    const { deps } = setup({ quotes: "error" });
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("memo");
    expect(vote.plan.memo).toContain("No swap attached: Jupiter gave no quote (Input and output mints are not allowed to be equal).");
  });

  it("a route that fails when simulated from the vault is not used: the next, smaller route is", async () => {
    const { deps, quoteCalls } = setup({ simulations: [failed6001, ok] });
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("swap");
    expect(quoteCalls()[1].url.searchParams.get("maxAccounts")).toBe("20");
  });

  it("every route failing its simulation: memo-only, with the program error", async () => {
    const { deps } = setup({ simulations: [failed6001, failed6001, failed6001] });
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("memo");
    expect(vote.plan.memo).toContain("Jupiter's route failed when simulated from the vault (program error 6001).");
  });

  it("a simulation that throws is that route's failure: the next route is tried, not the draft aborted", async () => {
    const { deps, quoteCalls } = setup();
    vi.mocked(deps.simulateVault!).mockRejectedValueOnce(new RangeError("encoding overruns Uint8Array"));
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("swap");
    expect(vote.plan.buffered).toBeFalsy();
    expect(quoteCalls()[1].url.searchParams.get("maxAccounts")).toBe("20");
  });

  it("every simulation throwing: memo-only once the ladder is exhausted, saying why", async () => {
    const { deps, quoteCalls } = setup();
    vi.mocked(deps.simulateVault!).mockRejectedValue(new Error("rpc down"));
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("memo");
    expect(vote.plan.memo).toContain("No swap attached: the route could not be simulated from the vault.");
    expect(quoteCalls()).toHaveLength(ROUTE_LADDER.length);
  });

  it("an oversized best route is not simulated: a smaller route that fits one transaction wins over the buffer (synthetic: 14 extra accounts on the unlimited route)", async () => {
    const { deps, quoteCalls } = setup();
    oversized(deps, 14, (limits) => limits.maxAccounts === undefined);
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("swap");
    expect(vote.plan.buffered).toBeFalsy();
    expect(quoteCalls()).toHaveLength(2);
    expect(deps.simulateVault).toHaveBeenCalledTimes(1);
  });

  it("a route too big for the members' execute transaction is never used, not even through a buffer (synthetic: 70 extra accounts)", async () => {
    const { deps } = setup();
    oversized(deps, 70, () => true);
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("memo");
    expect(vote.plan.memo).toContain("No swap attached: the route is too big for the transaction members send to execute the vote.");
    expect(deps.simulateVault).not.toHaveBeenCalled();
  });

  it("a rule's own action still obeys every cap: 90% of the position, and memo-only over 3% price impact", async () => {
    const action = { kind: "swap" as const, from: "SOL", to: USDC, amount: { percent: 100 } };
    const own: BrokenRuleInput = { ruleId: "r", ruleText: "if SOL drops 10% swap all SOL into USDC", now: "-12%", shareCap: null, onBreak: action };
    const capped = await planMainnetVote(setup().deps, ctx({ rule: own }));
    expect(capped.swap).toMatchObject({ sell: "0.0135 SOL", capped: true });
    const impact = await planMainnetVote(setup({ quotes: "high_impact" }).deps, ctx({ rule: own }));
    expect(impact.action).toBe("memo");
    expect(impact.plan.memo).toContain("over the 3% limit");
  });

  it("a rule's own action still swaps only inside the vault: a route needing another signer is refused", async () => {
    const own: BrokenRuleInput = { ruleId: "r", ruleText: "swap half", now: "-12%", shareCap: null, onBreak: { kind: "swap", from: "SOL", to: USDC, amount: { percent: 50 } } };
    const vote = await planMainnetVote(setup().deps, ctx({ rule: own, vault: "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn" }));
    expect(vote.action).toBe("memo");
    expect(vote.plan.memo).toContain("the route needs a signer other than the vault.");
  });

  it("a route that needs a signer other than the vault is refused", async () => {
    const { deps } = setup();
    const vote = await planMainnetVote(deps, ctx({ vault: "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn" }));
    expect(vote.action).toBe("memo");
    expect(vote.plan.memo).toContain("the route needs a signer other than the vault.");
  });

  it("the recorded route fits one transaction even with the longest memo", async () => {
    const { deps } = setup();
    const vote = await planMainnetVote(deps, ctx({ rule: { ...RULE, ruleText: "Keep at least 30% in stablecoins ".repeat(12) } }));
    expect(vote.plan.buffered).toBeFalsy();
    expect(fitsOneTransaction({ ...vote.plan, transactionIndex: 2 })).toBe(true);
  });

  it("too big for one transaction on every route: the best route goes through a transaction buffer (synthetic: 14 extra accounts on the recorded swap)", async () => {
    const { deps, quoteCalls } = setup();
    const real = deps.jupiter;
    const extra = Array.from({ length: 14 }, () => ({ pubkey: Keypair.generate().publicKey.toBase58(), isSigner: false, isWritable: false }));
    deps.jupiter = {
      quote: (request) => real.quote(request),
      swapInstructions: async (quote, user) => {
        const instructions = await real.swapInstructions(quote, user);
        return { ...instructions, swap: { ...instructions.swap, accounts: [...instructions.swap.accounts, ...extra] } };
      },
    };
    const vote = await planMainnetVote(deps, ctx());
    expect(vote.action).toBe("swap");
    expect(vote.plan.buffered).toBe(true);
    // Too big to simulate as one transaction: checked against the execute transaction's limits instead.
    expect(deps.simulateVault).not.toHaveBeenCalled();
    expect(fitsExecution({ ...vote.plan, transactionIndex: 2 })).toBe(true);
    expect(vote.swap?.sizing).toBe("buffer");
    expect(quoteCalls()).toHaveLength(ROUTE_LADDER.length);
    expect(fitsOneTransaction({ ...vote.plan, transactionIndex: 2 })).toBe(false);
  });

  it("a rule with no swap (a price drop with no action): memo-only, no quote", async () => {
    const { deps, quoteCalls } = setup();
    const vote = await planMainnetVote(deps, ctx({ rule: { ruleId: "r", ruleText: "Tell us if SOL drops 10% in a day", now: "-12%", shareCap: null } }));
    expect(vote.plan.memo).toBe("Thresh draft: Tell us if SOL drops 10% in a day broke: -12%. Suggested: the members review this break and decide the fix; this vote moves nothing.");
    expect(quoteCalls()).toHaveLength(0);
  });
});
