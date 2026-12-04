import { NATIVE_SOL_ADDRESS, WRAPPED_SOL_MINT } from "@/features/treasury/domain/coin-mints";

import type { BrokenRuleInput } from "./broken-rule";
import { MAX_VAULT_SHARE } from "./draft-size";
import type { SwapAction, SwapToken } from "./swap-action";
import { formatUnits, parseUnits, scaleUp } from "./token-amount";

/** USDC on Solana mainnet: what the default fixes sell into (brief, 2026-12-04). */
export const USDC: SwapToken = { symbol: "USDC", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 };

/** Sizing caps (our choice, to confirm; brief 2026-12-04): slippage 100 bps, price impact at most 3%. */
export const SWAP_SLIPPAGE_BPS = 100;
export const MAX_PRICE_IMPACT_PCT = 3;
/**
 * Value a swap may lose on the way (our choice, to confirm): the 1% slippage
 * limit plus 1% for fees, price impact and the gap between CoinGecko's price
 * and the route's. Sizing sells enough that the rule holds even then, so a
 * swap filled at its slippage limit still fixes the rule.
 */
export const SWAP_LOSS_ALLOWANCE = SWAP_SLIPPAGE_BPS / 10_000 + 0.01;

/** Extra sold over the route-priced need (our choice, to confirm): 0.2%. */
export const ROUTE_SIZE_MARGIN = 0.002;

/** One coin the vault holds, as the drafter sizes it (from the same balances the rule was checked on). */
export type VaultPosition = { mint: string; symbol: string; decimals: number; amountRaw: bigint; valueUsd: number | null; stable: boolean };
export type HoldingsView = { totalValueUsd: number; positions: VaultPosition[] };

/** What a swap should do before any quote: sell this much of a position into a token. */
export type SwapTarget = {
  sell: VaultPosition;
  /** Wanted amount, before the 90% cap. */
  amountRaw: bigint;
  buy: SwapToken;
  basis: "rule_action" | "coin_share" | "stable_share";
  /** The fix in words, for a memo-only fallback: "sell about $12 of SOL for USDC to bring it back to 40%". */
  suggestion: string;
};

export type SwapDecision = { kind: "swap"; target: SwapTarget } | { kind: "memo"; suggestion: string };

const NO_SWAP_SUGGESTION = "Suggested: the members review this break and decide the fix; this vote moves nothing.";

const usd = (value: number) => `$${value.toLocaleString("en-US", { maximumFractionDigits: value < 100 ? 2 : 0 })}`;
const largest = (positions: VaultPosition[]) => [...positions].sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))[0];

/**
 * Which swap fixes a broken rule, on mainnet: the rule's own action first;
 * else a coin share over its cap sells the excess of that coin for USDC, and a
 * stablecoin share under its minimum sells the largest non-stable holding for
 * USDC. A swap inside the vault keeps the total, so the excess is
 * total × (share - limit). Anything else, or a swap that can't be sized, is
 * memo-only with the fix in words. Pure.
 */
export function planSwap(rule: BrokenRuleInput, holdings: HoldingsView | null): SwapDecision {
  if (rule.onBreak) return actionSwap(rule.onBreak, holdings);
  if (!holdings || holdings.totalValueUsd <= 0) return { kind: "memo", suggestion: NO_SWAP_SUGGESTION };
  const total = holdings.totalValueUsd;

  if (rule.shareCap) {
    const { coin, sharePct, limitPct } = rule.shareCap;
    // Coin worth c of total T, selling x loses l·x: (c - x) / (T - l·x) <= L when x >= (c - L·T) / (1 - L·l).
    const coinUsd = (total * sharePct) / 100;
    const limit = limitPct / 100;
    const sellUsd = (coinUsd - limit * total) / (1 - limit * SWAP_LOSS_ALLOWANCE);
    const suggestion = `Suggested: sell about ${usd(sellUsd)} of ${coin} for USDC to bring it back to ${limitPct}%.`;
    const position = largest(holdings.positions.filter((p) => p.symbol.toUpperCase() === coin.toUpperCase() && (p.valueUsd ?? 0) > 0));
    if (!position || position.mint === USDC.mint) return { kind: "memo", suggestion };
    return { kind: "swap", target: { sell: position, amountRaw: scaleUp(position.amountRaw, sellUsd / (position.valueUsd as number)), buy: USDC, basis: "coin_share", suggestion } };
  }

  if (rule.stableFloor) {
    const { sharePct, minPct } = rule.stableFloor;
    // Stables worth S of total T, selling x of a coin for (1 - l)·x of USDC: (S + (1 - l)·x) / (T - l·x) >= M when x >= (M·T - S) / (1 - l·(1 - M)).
    const min = minPct / 100;
    const buyUsd = (min * total - (total * sharePct) / 100) / (1 - SWAP_LOSS_ALLOWANCE * (1 - min));
    const position = largest(holdings.positions.filter((p) => !p.stable && (p.valueUsd ?? 0) > 0));
    const suggestion = `Suggested: sell about ${usd(buyUsd)} of ${position?.symbol ?? "the largest coin"} for USDC to reach ${minPct}% in stablecoins.`;
    if (!position) return { kind: "memo", suggestion };
    return { kind: "swap", target: { sell: position, amountRaw: scaleUp(position.amountRaw, buyUsd / (position.valueUsd as number)), buy: USDC, basis: "stable_share", suggestion } };
  }

  return { kind: "memo", suggestion: NO_SWAP_SUGGESTION };
}

function actionSwap(action: SwapAction, holdings: HoldingsView | null): SwapDecision {
  const amountWords = "percent" in action.amount ? `${action.amount.percent}% of` : `${action.amount.units}`;
  const suggestion = `Suggested (the rule's action): swap ${amountWords} ${action.from} into ${action.to.symbol}.`;
  const position = holdings ? largest(holdings.positions.filter((p) => p.symbol.toUpperCase() === action.from.toUpperCase())) : undefined;
  if (!position || position.amountRaw <= BigInt(0) || inputMint(position.mint) === action.to.mint) return { kind: "memo", suggestion };
  const amountRaw = "percent" in action.amount ? scaleUp(position.amountRaw, action.amount.percent / 100) : parseUnits(action.amount.units, position.decimals);
  if (amountRaw === null || amountRaw <= BigInt(0)) return { kind: "memo", suggestion };
  return { kind: "swap", target: { sell: position, amountRaw, buy: action.to, basis: "rule_action", suggestion } };
}

/**
 * The sale that fixes a share rule at the route's own price: CoinGecko's
 * price can sit above what the route pays (2.3% on 2026-12-04, more than the
 * loss allowance), so after a quote the sale is sized again with the coin at
 * CoinGecko's value going out and the route's minimum output coming in.
 * Selling a raw units (v USD each by CoinGecko, r USD each at the route's
 * minimum): a coin share at most L needs a >= (C - L·T) / (v·(1 - L) + L·r);
 * a stablecoin share at least M needs a >= (M·T - S) / (r·(1 - M) + M·v).
 * Null for a rule's own action (its size is the member's) or anything that
 * can't be sized. Pure.
 */
export function routeSizedAmount(rule: BrokenRuleInput, holdings: HoldingsView, target: SwapTarget, quotedRaw: bigint, minOutUsd: number): bigint | null {
  if (target.basis === "rule_action" || quotedRaw <= BigInt(0) || target.sell.amountRaw <= BigInt(0) || !target.sell.valueUsd) return null;
  const v = target.sell.valueUsd / Number(target.sell.amountRaw);
  const r = minOutUsd / Number(quotedRaw);
  const total = holdings.totalValueUsd;
  let needed: number;
  if (target.basis === "coin_share" && rule.shareCap) {
    const limit = rule.shareCap.limitPct / 100;
    const coinUsd = holdings.positions.filter((p) => p.symbol === target.sell.symbol).reduce((sum, p) => sum + (p.valueUsd ?? 0), 0);
    needed = (coinUsd - limit * total) / (v * (1 - limit) + limit * r);
  } else if (target.basis === "stable_share" && rule.stableFloor) {
    const min = rule.stableFloor.minPct / 100;
    const stableUsd = holdings.positions.filter((p) => p.stable).reduce((sum, p) => sum + (p.valueUsd ?? 0), 0);
    needed = (min * total - stableUsd) / (r * (1 - min) + min * v);
  } else {
    return null;
  }
  // A little over the exact need: the second quote's price for the larger amount can be a hair lower.
  return Number.isFinite(needed) && needed > 0 ? BigInt(Math.ceil(needed * (1 + ROUTE_SIZE_MARGIN))) : null;
}

/** Never more than 90% of the position as read on chain now (brief, 2026-12-04). */
export function capSale(wantedRaw: bigint, heldRaw: bigint): { amountRaw: bigint; capped: boolean } {
  const ceiling = (heldRaw * BigInt(Math.round(MAX_VAULT_SHARE * 100))) / BigInt(100);
  return wantedRaw > ceiling ? { amountRaw: ceiling, capped: true } : { amountRaw: wantedRaw, capped: false };
}

/** The mint Jupiter swaps from: native SOL goes in as wrapped SOL (wrapped and unwrapped by the route). */
export const inputMint = (mint: string) => (mint === NATIVE_SOL_ADDRESS ? WRAPPED_SOL_MINT : mint);

/** "2026-12-04 13:50 UTC". */
export function quoteTime(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** "0.00265276 SOL": every digit of the raw amount, so the memo names exactly what the vote moves. */
export const tokenText = (raw: bigint, decimals: number, symbol: string) => `${formatUnits(raw, decimals, decimals)} ${symbol}`;

/**
 * The rule's reading after a swap that sold sellUsd of a coin for receiveUsd
 * of USDC (percent): the coin's share for a coin_share fix, the stablecoin
 * share for a stable_share fix; null for a rule's own action. Pure.
 */
export function projectedReading(target: SwapTarget, holdings: HoldingsView, sellUsd: number, receiveUsd: number): number | null {
  const total = holdings.totalValueUsd - sellUsd + receiveUsd;
  if (total <= 0) return null;
  if (target.basis === "coin_share") {
    const coinUsd = holdings.positions.filter((p) => p.symbol === target.sell.symbol).reduce((sum, p) => sum + (p.valueUsd ?? 0), 0);
    return ((coinUsd - sellUsd) / total) * 100;
  }
  if (target.basis === "stable_share") {
    const stableUsd = holdings.positions.filter((p) => p.stable).reduce((sum, p) => sum + (p.valueUsd ?? 0), 0);
    return ((stableUsd + receiveUsd) / total) * 100;
  }
  return null;
}
