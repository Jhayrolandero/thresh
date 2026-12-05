import { allOf, metric, payments, type Check } from "./check";
import { formatUsd } from "./format";
import { ANY_COIN, type Family } from "./signals";
import type { RuleSnapshot, SnapshotCoin, SnapshotHoldings } from "./snapshot";

export type StarterRule = { text: string; check: Check };

/** One rule of the fitted pool: the fallback and fill-in for the rules the model writes. The id is stable (it names the rule, never a coin). */
export type StarterCandidate = StarterRule & { id: string; family: Family };

const MAX_RULES = 4;

/** What the candidates are fitted to, read once from the holdings. */
type Fit = {
  /** The largest non-stable coin. */
  top: SnapshotCoin | undefined;
  /** The largest stablecoin. */
  topStable: SnapshotCoin | undefined;
  nonStableCount: number;
  stableSharePct: number;
  /** null when the total value is not a usable dollar amount. */
  totalValueUsd: number | null;
};

const coinShareAtMost = (coin: string, threshold: number) => allOf(metric({ signal: "coin_share", coin, op: "<=", threshold }));
const stableShareAtLeast = (threshold: number) => allOf(metric({ signal: "stable_share", op: ">=", threshold }));
const coinDrop = (coin: string, window: "24h" | "7d", pct: number) => allOf(metric({ signal: "coin_change", coin, window, op: ">", threshold: -pct }));
const newPayeeOver = (usd: number) => allOf(payments({ field: "amount_usd", op: ">", value: usd }, { field: "to_new_address", op: "=", value: true }));
const paymentOver = (usd: number) => allOf(payments({ field: "amount_usd", op: ">", value: usd }));

/** The rules that need no holdings: shown when the holdings are unknown or empty. */
const FALLBACK: StarterRule[] = [
  { text: "Flag payments to new addresses over $2,500", check: newPayeeOver(2500) },
  { text: "Tell us when a coin drops 15% in a day", check: coinDrop(ANY_COIN, "24h", 15) },
  { text: "Flag any payment above $10,000", check: paymentOver(10_000) },
];

const NICE_STEPS = [1, 2, 2.5, 5, 10];

/** The nearest of 1, 2, 2.5, 5 x 10^n (a tie goes to the smaller one), as a whole number of dollars. */
function niceNumber(value: number): number {
  if (!(value > 0)) return 0;
  const scale = 10 ** Math.floor(Math.log10(value));
  const step = NICE_STEPS.reduce((best, s) => (Math.abs(s * scale - value) < Math.abs(best * scale - value) ? s : best));
  return Math.round(step * scale);
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const ceilTo5 = (pct: number) => Math.ceil(pct / 5) * 5;
const floorTo5 = (pct: number) => Math.floor(pct / 5) * 5;

function fitOf(holdings: SnapshotHoldings): Fit {
  const nonStable = holdings.coins.filter((c) => !c.stable);
  const total = holdings.totalValueUsd;
  return {
    top: nonStable[0],
    topStable: holdings.coins.find((c) => c.stable),
    nonStableCount: nonStable.length,
    stableSharePct: holdings.stableSharePct,
    totalValueUsd: Number.isFinite(total) && total > 0 ? total : null,
  };
}

function mixCandidates({ top }: Fit): StarterCandidate[] {
  if (!top) return [];
  const out: StarterCandidate[] = [];
  // Broken now on purpose when it applies: it flags the concentration.
  if (top.sharePct > 40) out.push({ id: "mix-cap-40", family: "Mix", text: "No single coin above 40% of the treasury", check: coinShareAtMost(ANY_COIN, 40) });
  if (top.sharePct >= 25) {
    const limit = Math.min(95, ceilTo5(top.sharePct) + 5);
    out.push({ id: "mix-top-limit", family: "Mix", text: `Keep ${top.symbol} at or below ${limit}% of the treasury`, check: coinShareAtMost(top.symbol, limit) });
  }
  return out;
}

function stablecoinCandidates({ stableSharePct, topStable }: Fit): StarterCandidate[] {
  const out: StarterCandidate[] = [];
  if (stableSharePct < 30) {
    out.push({ id: "stable-floor", family: "Stablecoins", text: "Keep at least 30% in stablecoins", check: stableShareAtLeast(30) });
  } else {
    const floor = Math.max(10, floorTo5(stableSharePct - 10));
    out.push({ id: "stable-floor", family: "Stablecoins", text: `Keep at least ${floor}% in stablecoins`, check: stableShareAtLeast(floor) });
  }
  // Depeg watch.
  if (topStable && topStable.sharePct >= 5) {
    out.push({ id: "stable-depeg", family: "Stablecoins", text: `Tell us if ${topStable.symbol} drops 2% in a day`, check: coinDrop(topStable.symbol, "24h", 2) });
  }
  return out;
}

function priceCandidates({ top, nonStableCount }: Fit): StarterCandidate[] {
  const out: StarterCandidate[] = [];
  if (top) {
    out.push({ id: "price-top-24h", family: "Price", text: `Tell us if ${top.symbol} drops 10% in a day`, check: coinDrop(top.symbol, "24h", 10) });
    out.push({ id: "price-top-7d", family: "Price", text: `Tell us if ${top.symbol} falls 25% in a week`, check: coinDrop(top.symbol, "7d", 25) });
  }
  if (nonStableCount >= 3) out.push({ id: "price-any-24h", family: "Price", text: "Tell us when a coin drops 15% in a day", check: coinDrop(ANY_COIN, "24h", 15) });
  return out;
}

function paymentCandidates({ totalValueUsd }: Fit): StarterCandidate[] {
  if (totalValueUsd === null) return [];
  const newPayee = clamp(niceNumber(totalValueUsd * 0.01), 500, 250_000);
  const big = clamp(niceNumber(totalValueUsd * 0.05), 1_000, 1_000_000);
  return [
    { id: "pay-new-payee", family: "Payments", text: `Flag payments to new addresses over ${formatUsd(newPayee)}`, check: newPayeeOver(newPayee) },
    { id: "pay-large", family: "Payments", text: `Flag any payment above ${formatUsd(big)}`, check: paymentOver(big) },
  ];
}

/** Every candidate that applies, in priority order. */
function candidatePool(fit: Fit): StarterCandidate[] {
  return [...mixCandidates(fit), ...stablecoinCandidates(fit), ...priceCandidates(fit), ...paymentCandidates(fit)];
}

/** The first candidate of each family, then the rest in pool order to fill up; returned in pool order. */
export function defaultPick(pool: readonly StarterCandidate[]): StarterCandidate[] {
  const families = new Set<Family>();
  const chosen = new Set<number>();
  pool.forEach((c, i) => {
    if (families.has(c.family)) return;
    families.add(c.family);
    chosen.add(i);
  });
  for (let i = 0; i < pool.length && chosen.size < MAX_RULES; i++) chosen.add(i);
  return pool.filter((_, i) => chosen.has(i)).slice(0, MAX_RULES);
}

const hasHoldings = (snapshot: RuleSnapshot) => snapshot.holdings.status === "ok" && snapshot.holdings.data.coins.length > 0;

/** How many starter rules are shown. */
export const STARTER_COUNT = MAX_RULES;

/**
 * Every starter rule that applies to this treasury, in priority order: the
 * pool the shown ones are chosen from. Empty when the holdings are unknown or
 * empty (starterRules gives the rules that need none).
 */
export function starterCandidates(snapshot: RuleSnapshot): StarterCandidate[] {
  if (snapshot.holdings.status !== "ok" || snapshot.holdings.data.coins.length === 0) return [];
  return candidatePool(fitOf(snapshot.holdings.data));
}

/**
 * Up to four starter rules fitted to the treasury: a pool of candidates whose
 * coins and limits come from its own holdings (top coin, stablecoin share,
 * total value), one per family where it can, filled up from the rest.
 * Deterministic: the same snapshot gives the same rules (the fallback when the
 * model's own rules can't be written). With no holdings, the three rules that need none.
 */
export function starterRules(snapshot: RuleSnapshot): StarterRule[] {
  if (!hasHoldings(snapshot)) return FALLBACK.map((r) => ({ ...r }));
  return defaultPick(starterCandidates(snapshot)).map(({ text, check }) => ({ text, check }));
}
