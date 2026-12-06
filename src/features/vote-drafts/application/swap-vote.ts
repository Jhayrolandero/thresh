import { JupiterError, type JupiterQuote, type RouteLimits, type SwapQuoter } from "../data/jupiter-client";
import { fitsExecution, fitsOneTransaction, type DraftPlan, type Simulation, type SquadsReader, type VaultAction } from "../data/squads-chain";
import type { BrokenRuleInput } from "../domain/broken-rule";
import { memoOnlyMemo, swapMemo } from "../domain/draft-memo";
import {
  MAX_PRICE_IMPACT_PCT,
  SWAP_SLIPPAGE_BPS,
  USDC,
  capSale,
  inputMint,
  planSwap,
  projectedReading,
  quoteTime,
  routeSizedAmount,
  tokenText,
  type HoldingsView,
  type SwapTarget,
} from "../domain/swap-plan";
import type { SwapSummary } from "../domain/vote-draft";

/**
 * Route size levers, in order (brief, 2026-12-04: "lower maxAccounts / direct
 * routes first"): Jupiter's best route, then at most 20 accounts, then direct
 * routes only. If none fits one transaction, the best route goes through a
 * Squads transaction buffer.
 */
export const ROUTE_LADDER: readonly RouteLimits[] = [{}, { maxAccounts: 20 }, { maxAccounts: 20, onlyDirectRoutes: true }];

export type SwapVoteDeps = {
  jupiter: SwapQuoter;
  reader: Pick<SquadsReader, "tokenBalance" | "lookupTables">;
  /** Simulates the vault's own message (members' execution, now); a route that fails or throws is not used. Absent: not simulated. */
  simulateVault?: (plan: DraftPlan) => Promise<Simulation>;
  now: () => number;
};

/** One side of a planned swap, in raw units: what a suggestion stores. */
export type TradeSide = { mint: string; symbol: string; decimals: number; amountRaw: bigint };

/** A mainnet vote, ready to reserve and send. */
export type PlannedVote = {
  plan: Omit<DraftPlan, "transactionIndex">;
  swap: SwapSummary | null;
  action: "swap" | "memo";
  /** The swap's mints and raw amounts (the quoted output on the buy side); null for memo-only. */
  trade: { sell: TradeSide; buy: TradeSide } | null;
  /** Why no swap is attached (memo-only); null for a swap. */
  noSwap: string | null;
};

/**
 * Limits on a route for a vote that someone other than Thresh creates (a member, Level 1): the create transaction
 * must pass `fits` (one transaction with room for the wallet's own instructions), and there is no transaction
 * buffer fallback. Absent: Thresh's own drafting (fitsOneTransaction, buffer allowed).
 */
export type RouteFit = { fits: (plan: DraftPlan) => boolean; buffer: false };

type Context = { multisig: string; vault: string; vaultIndex: number; rule: BrokenRuleInput; holdings: HoldingsView | null };

/**
 * What a mainnet vote does for a broken rule: a Jupiter swap inside the vault
 * (the vault is the swapper, so money never leaves the Squad), held to 90% of
 * the position on chain now, 100 bps slippage and at most 3% price impact; or,
 * when no swap fits the rule or the swap is refused, a memo-only vote with the
 * fix in words and the reason. Never throws for a quote problem: that is a
 * memo-only vote. A chain read that fails throws (no vote on a guess).
 */
export async function planMainnetVote(deps: SwapVoteDeps, ctx: Context, fit?: RouteFit): Promise<PlannedVote> {
  const decision = planSwap(ctx.rule, ctx.holdings);
  if (decision.kind === "memo") return memoVote(ctx, decision.suggestion, "no swap fits this rule.");
  return planTargetSwap(deps, ctx, decision.target, fit);
}

/**
 * The swap for a target (what to sell, how much, into what), held to 90% of the vault's position on chain now, down
 * the route ladder; memo-only (with the reason) when none can be used. A member's create (Level 1) passes the
 * suggestion's own target, with no holdings (no re-sizing) and its RouteFit.
 */
export async function planTargetSwap(deps: SwapVoteDeps, ctx: Context, target: SwapTarget, fit?: RouteFit): Promise<PlannedVote> {
  const held = await deps.reader.tokenBalance(ctx.vault, target.sell.mint);
  const { amountRaw, capped } = capSale(target.amountRaw, held);
  if (amountRaw <= BigInt(0)) {
    const why = `the vault holds no ${target.sell.symbol} on chain now.`;
    return memoVote(ctx, `${target.suggestion} No swap attached: ${why}`, why);
  }

  let bufferCandidate: PlannedVote | null = null;
  let firstRefusal: string | null = null;
  const cap = (wanted: bigint) => capSale(wanted, held);
  for (const limits of ROUTE_LADDER) {
    const built = await buildSwap(deps, ctx, target, { amountRaw, capped }, cap, limits);
    // A route that can't be used (refused, can't execute, fails its simulation) moves on to the next, smaller one.
    if (built.kind === "refused") {
      firstRefusal ??= built.reason;
      continue;
    }
    const plan = { ...built.vote.plan, transactionIndex: 1 };
    if (!fitsExecution(plan)) {
      firstRefusal ??= "the route is too big for the transaction members send to execute the vote.";
      continue;
    }
    if (fit && !fit.fits(plan)) {
      firstRefusal ??= "the route is too big to create in one transaction with room for the wallet's own checks.";
      continue;
    }
    if (!fit && !fitsOneTransaction(plan)) {
      // Too big to create (or simulate) in one transaction: kept for a Squads transaction buffer, unless a smaller route fits.
      bufferCandidate ??= built.vote;
      continue;
    }
    const refusal = await failedSimulation(deps, built.vote);
    if (refusal !== null) {
      firstRefusal ??= refusal;
      continue;
    }
    return built.vote;
  }
  // Every route tried: the first that only a buffer can carry, else memo-only with the first reason.
  if (bufferCandidate) return { ...bufferCandidate, plan: { ...bufferCandidate.plan, buffered: true }, swap: bufferCandidate.swap && { ...bufferCandidate.swap, sizing: "buffer" } };
  const why = firstRefusal ?? "no route was found.";
  return memoVote(ctx, `${target.suggestion} No swap attached: ${why}`, why);
}

type Built = { kind: "swap"; vote: PlannedVote } | { kind: "refused"; reason: string };

type Sized = { amountRaw: bigint; capped: boolean };

async function buildSwap(deps: SwapVoteDeps, ctx: Context, target: SwapTarget, sized: Sized, cap: (wanted: bigint) => Sized, limits: RouteLimits): Promise<Built> {
  const ask = (amount: bigint) => deps.jupiter.quote({ inputMint: inputMint(target.sell.mint), outputMint: target.buy.mint, amount, slippageBps: SWAP_SLIPPAGE_BPS, limits });
  let { amountRaw: amount, capped } = sized;
  let quote: JupiterQuote;
  let quotedAt: number;
  try {
    quote = await ask(amount);
    // Sized again at the route's own price when CoinGecko's sat higher (one more quote, never past the 90% cap).
    const resized = ctx.holdings && target.buy.mint === USDC.mint ? routeSizedAmount(ctx.rule, ctx.holdings, target, amount, Number(quote.minOutAmount) / 10 ** USDC.decimals) : null;
    if (resized !== null && resized > amount) {
      ({ amountRaw: amount, capped } = cap(resized));
      quote = await ask(amount);
    }
    quotedAt = deps.now();
  } catch (error) {
    return { kind: "refused", reason: `Jupiter gave no quote (${jupiterWords(error)}).` };
  }
  if (quote.priceImpactPct > MAX_PRICE_IMPACT_PCT) {
    return { kind: "refused", reason: `Jupiter's price impact is ${quote.priceImpactPct.toFixed(2)}%, over the ${MAX_PRICE_IMPACT_PCT}% limit.` };
  }
  let instructions;
  try {
    instructions = await deps.jupiter.swapInstructions(quote, ctx.vault);
  } catch (error) {
    return { kind: "refused", reason: `Jupiter gave no swap instructions (${jupiterWords(error)}).` };
  }
  if (instructions.other.length > 0) return { kind: "refused", reason: "the route needs instructions Thresh doesn't put in a vault transaction." };
  const all = [...instructions.setup, instructions.swap, ...(instructions.cleanup ? [instructions.cleanup] : [])];
  // Inside a vault transaction only the vault can sign.
  if (all.some((ix) => ix.accounts.some((a) => a.isSigner && a.pubkey !== ctx.vault))) return { kind: "refused", reason: "the route needs a signer other than the vault." };
  const lookupTables = await deps.reader.lookupTables(instructions.lookupTables);

  const swap: SwapSummary = {
    projected: projection(ctx, target, amount, quote),
    sell: tokenText(amount, target.sell.decimals, target.sell.symbol),
    receive: tokenText(quote.outAmount, target.buy.decimals, target.buy.symbol),
    minimumReceive: tokenText(quote.minOutAmount, target.buy.decimals, target.buy.symbol),
    quotedAt,
    slippageBps: quote.slippageBps,
    priceImpactPct: quote.priceImpactPct,
    capped,
    sizing: "direct",
  };
  const memo = swapMemo(ctx.rule.ruleText, ctx.rule.now, { sell: swap.sell, receive: swap.receive, quotedAt: quoteTime(quotedAt) });
  const action: VaultAction = { kind: "swap", instructions: all, lookupTables };
  const trade = {
    sell: { mint: target.sell.mint, symbol: target.sell.symbol, decimals: target.sell.decimals, amountRaw: amount },
    buy: { mint: target.buy.mint, symbol: target.buy.symbol, decimals: target.buy.decimals, amountRaw: quote.outAmount },
  };
  return { kind: "swap", vote: { plan: { multisig: ctx.multisig, vaultIndex: ctx.vaultIndex, memo, action }, swap, action: "swap", trade, noSwap: null } };
}

function memoVote(ctx: Context, suggestion: string, why: string): PlannedVote {
  return {
    plan: { multisig: ctx.multisig, vaultIndex: ctx.vaultIndex, memo: memoOnlyMemo(ctx.rule.ruleText, ctx.rule.now, suggestion), action: { kind: "memo" } },
    swap: null,
    action: "memo",
    trade: null,
    noSwap: why,
  };
}

/** Jupiter's own words are safe to show; anything else (network errors) is not. */
const jupiterWords = (error: unknown) => (error instanceof JupiterError ? error.message : "Jupiter could not be reached");

/** The rule's reading after the swap, at the quoted output and at the slippage limit (USDC counts at $1). */
function projection(ctx: Context, target: SwapTarget, amount: bigint, quote: JupiterQuote): SwapSummary["projected"] {
  if (!ctx.holdings || target.buy.mint !== USDC.mint || !target.sell.valueUsd || target.sell.amountRaw <= BigInt(0)) return null;
  const sellUsd = (Number(amount) / Number(target.sell.amountRaw)) * target.sell.valueUsd;
  const usdc = (raw: bigint) => Number(raw) / 10 ** USDC.decimals;
  const quoted = projectedReading(target, ctx.holdings, sellUsd, usdc(quote.outAmount));
  const minimum = projectedReading(target, ctx.holdings, sellUsd, usdc(quote.minOutAmount));
  return quoted === null || minimum === null ? null : { quoted, minimum };
}

/** Why a built swap can't execute now, from simulating the vault's message; null when it can (or nothing simulates). */
async function failedSimulation(deps: SwapVoteDeps, vote: PlannedVote): Promise<string | null> {
  if (!deps.simulateVault) return null;
  let result: Simulation;
  try {
    result = await deps.simulateVault({ ...vote.plan, transactionIndex: 1 });
  } catch {
    // Couldn't be simulated (too big, or the node failed): not proven to execute, so not used.
    return "the route could not be simulated from the vault.";
  }
  if (result.ok) return null;
  const code = /"Custom":(\d+)/.exec(result.error ?? "")?.[1];
  return `Jupiter's route failed when simulated from the vault${code ? ` (program error ${code})` : ""}.`;
}
