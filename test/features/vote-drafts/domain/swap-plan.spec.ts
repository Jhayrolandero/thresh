import { describe, expect, it } from "vitest";

import { NATIVE_SOL_ADDRESS, WRAPPED_SOL_MINT } from "@/features/treasury/domain/coin-mints";
import type { BrokenRuleInput } from "@/features/vote-drafts/domain/broken-rule";
import type { SwapAction } from "@/features/vote-drafts/domain/swap-action";
import {
  SWAP_LOSS_ALLOWANCE,
  USDC,
  capSale,
  inputMint,
  planSwap,
  projectedReading,
  quoteTime,
  routeSizedAmount,
  type HoldingsView,
  type SwapTarget,
  type VaultPosition,
} from "@/features/vote-drafts/domain/swap-plan";

const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const JUP = { symbol: "JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6 };

const sol = (amount: number, valueUsd: number): VaultPosition => ({ mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: BigInt(amount * 1e9), valueUsd, stable: false });
const usdc = (valueUsd: number): VaultPosition => ({ mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: BigInt(valueUsd * 1e6), valueUsd, stable: true });
const bonk = (valueUsd: number): VaultPosition => ({ mint: BONK_MINT, symbol: "BONK", decimals: 5, amountRaw: BigInt(valueUsd * 1e5 * 50_000), valueUsd, stable: false });
const holdings = (...positions: VaultPosition[]): HoldingsView => ({ totalValueUsd: positions.reduce((s, p) => s + (p.valueUsd ?? 0), 0), positions });
const rule = (extra: Partial<BrokenRuleInput>): BrokenRuleInput => ({ ruleId: "r", ruleText: "rule", now: "now", shareCap: null, ...extra });

/** The USD a target sells, from its position's price. */
const sellUsd = (target: SwapTarget) => (Number(target.amountRaw) / Number(target.sell.amountRaw)) * (target.sell.valueUsd as number);
const swapTarget = (decision: ReturnType<typeof planSwap>) => {
  if (decision.kind !== "swap") throw new Error(`expected a swap, got memo: ${decision.suggestion}`);
  return decision.target;
};

describe("planSwap: coin share over its cap", () => {
  const view = holdings(sol(10, 600), usdc(400));
  const target = swapTarget(planSwap(rule({ shareCap: { coin: "SOL", sharePct: 60, limitPct: 40 } }), view));

  it("sells the excess of that coin for USDC", () => {
    expect(target).toMatchObject({ sell: { symbol: "SOL", mint: NATIVE_SOL_ADDRESS }, buy: USDC, basis: "coin_share" });
    // (c - L·T) / (1 - L·l) = (600 - 400) / (1 - 0.4 · 0.02)
    expect(sellUsd(target)).toBeCloseTo(200 / (1 - 0.4 * SWAP_LOSS_ALLOWANCE), 3);
    expect(target.suggestion).toBe("Suggested: sell about $202 of SOL for USDC to bring it back to 40%.");
  });

  it("still fixes the rule when the swap fills at the loss allowance", () => {
    const sold = sellUsd(target);
    expect(projectedReading(target, view, sold, sold * (1 - SWAP_LOSS_ALLOWANCE))).toBeLessThanOrEqual(40);
    expect(projectedReading(target, view, sold, sold)).toBeLessThan(40);
  });

  it("a cap on USDC itself is memo-only: there is nothing to sell it for", () => {
    const decision = planSwap(rule({ shareCap: { coin: "USDC", sharePct: 60, limitPct: 40 } }), holdings(sol(1, 400), usdc(600)));
    expect(decision).toEqual({ kind: "memo", suggestion: "Suggested: sell about $202 of USDC for USDC to bring it back to 40%." });
  });

  it("a coin the vault doesn't hold is memo-only", () => {
    expect(planSwap(rule({ shareCap: { coin: "JUP", sharePct: 60, limitPct: 40 } }), view).kind).toBe("memo");
  });
});

describe("planSwap: stablecoin share under its minimum", () => {
  it("sells the largest non-stable holding for USDC, enough to reach the minimum after the loss allowance", () => {
    const view = holdings(bonk(300), sol(10, 500), usdc(200));
    const target = swapTarget(planSwap(rule({ stableFloor: { sharePct: 20, minPct: 30 } }), view));
    expect(target).toMatchObject({ sell: { symbol: "SOL" }, buy: USDC, basis: "stable_share" });
    const sold = sellUsd(target);
    // (M·T - S) / (1 - l·(1 - M)) = (300 - 200) / (1 - 0.02 · 0.7)
    expect(sold).toBeCloseTo(100 / (1 - SWAP_LOSS_ALLOWANCE * 0.7), 3);
    expect(projectedReading(target, view, sold, sold * (1 - SWAP_LOSS_ALLOWANCE))).toBeGreaterThanOrEqual(30);
    expect(target.suggestion).toBe("Suggested: sell about $101 of SOL for USDC to reach 30% in stablecoins.");
  });

  it("a vault of stablecoins only is memo-only", () => {
    expect(planSwap(rule({ stableFloor: { sharePct: 20, minPct: 30 } }), holdings(usdc(100))).kind).toBe("memo");
  });
});

describe("planSwap: the rule's own action wins", () => {
  const action = (amount: SwapAction["amount"], to = JUP, from = "SOL"): SwapAction => ({ kind: "swap", from, to, amount });
  const view = holdings(sol(10, 600), usdc(400));

  it("a percent of the position, into the rule's token, over the default sizing", () => {
    const target = swapTarget(planSwap(rule({ shareCap: { coin: "SOL", sharePct: 60, limitPct: 40 }, onBreak: action({ percent: 50 }) }), view));
    expect(target).toMatchObject({ amountRaw: BigInt(5e9), buy: JUP, basis: "rule_action" });
  });

  it("a number of tokens", () => {
    expect(swapTarget(planSwap(rule({ onBreak: action({ units: "1.5" }) }), view)).amountRaw).toBe(BigInt(1.5e9));
  });

  it("is memo-only, with the action in words, when the vault doesn't hold the coin or it swaps into itself", () => {
    expect(planSwap(rule({ onBreak: action({ percent: 50 }, JUP, "BONK") }), view)).toEqual({ kind: "memo", suggestion: "Suggested (the rule's action): swap 50% of BONK into JUP." });
    expect(planSwap(rule({ onBreak: action({ units: "2" }, { symbol: "SOL", mint: WRAPPED_SOL_MINT, decimals: 9 }) }), view)).toEqual({
      kind: "memo",
      suggestion: "Suggested (the rule's action): swap 2 SOL into SOL.",
    });
    expect(planSwap(rule({ onBreak: action({ percent: 50 }) }), null).kind).toBe("memo");
  });
});

describe("planSwap: anything else is memo-only", () => {
  it("a price-change rule with no action, or no holdings", () => {
    const memo = { kind: "memo", suggestion: "Suggested: the members review this break and decide the fix; this vote moves nothing." };
    expect(planSwap(rule({}), holdings(sol(10, 600)))).toEqual(memo);
    expect(planSwap(rule({ shareCap: { coin: "SOL", sharePct: 60, limitPct: 40 } }), null)).toEqual(memo);
  });
});

describe("capSale", () => {
  it("never sells more than 90% of what the vault holds on chain now", () => {
    expect(capSale(BigInt(950), BigInt(1000))).toEqual({ amountRaw: BigInt(900), capped: true });
    expect(capSale(BigInt(500), BigInt(1000))).toEqual({ amountRaw: BigInt(500), capped: false });
    expect(capSale(BigInt(5), BigInt(0))).toEqual({ amountRaw: BigInt(0), capped: true });
  });
});

describe("helpers", () => {
  it("native SOL goes to Jupiter as wrapped SOL", () => {
    expect(inputMint(NATIVE_SOL_ADDRESS)).toBe(WRAPPED_SOL_MINT);
    expect(inputMint(BONK_MINT)).toBe(BONK_MINT);
  });

  it("writes the quote time in UTC to the minute", () => {
    expect(quoteTime(Date.parse("2026-12-04T14:07:31Z"))).toBe("2026-12-04 14:07 UTC");
  });
});

describe("routeSizedAmount: sized again at the route's own price", () => {
  it("a stablecoin minimum: sells enough that the rule holds at the route's minimum output", () => {
    // CoinGecko values SOL at $66.30; the route pays at least $64.17 (2026-12-04: 2.3% lower, past the loss allowance).
    const view = holdings(sol(0.03, 1.989), usdc(0.5));
    const rule0 = rule({ stableFloor: { sharePct: 20.1, minPct: 30 } });
    const target = swapTarget(planSwap(rule0, view));
    const minOutPerSol = 64.17;
    const atCoinGecko = projectedReading(target, view, sellUsd(target), (Number(target.amountRaw) / 1e9) * minOutPerSol)!;
    expect(atCoinGecko).toBeLessThan(30);
    const resized = routeSizedAmount(rule0, view, target, target.amountRaw, (Number(target.amountRaw) / 1e9) * minOutPerSol)!;
    expect(resized).toBeGreaterThan(target.amountRaw);
    const sold = (Number(resized) / Number(target.sell.amountRaw)) * 1.989;
    const reading = projectedReading(target, view, sold, (Number(resized) / 1e9) * minOutPerSol)!;
    expect(reading).toBeGreaterThanOrEqual(30);
    expect(reading).toBeLessThan(30.1);
  });

  it("a coin share cap: the same at the route's price", () => {
    const view = holdings(sol(10, 600), usdc(400));
    const rule0 = rule({ shareCap: { coin: "SOL", sharePct: 60, limitPct: 40 } });
    const target = swapTarget(planSwap(rule0, view));
    const resized = routeSizedAmount(rule0, view, target, BigInt(1e9), 55)!;
    const sold = (Number(resized) / 1e10) * 600;
    const reading = projectedReading(target, view, sold, (Number(resized) / 1e9) * 55)!;
    expect(reading).toBeLessThanOrEqual(40);
    expect(reading).toBeGreaterThan(39.9);
  });

  it("leaves a rule's own action at the member's size", () => {
    const view = holdings(sol(10, 600));
    const target = swapTarget(planSwap(rule({ onBreak: { kind: "swap", from: "SOL", to: JUP, amount: { percent: 50 } } }), view));
    expect(routeSizedAmount(rule({}), view, target, target.amountRaw, 1)).toBeNull();
  });
});
