import type { Check } from "./check";
import { ANY_COIN } from "./signals";

const MULTIPLIERS: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/** Every number a member wrote: "$2,500" → 2500, "2k" → 2000, "1.5 million" → 1500000, "15%" → 15. */
export function numbersIn(text: string): number[] {
  const found: number[] = [];
  const pattern = /(?<![\d.,])(\d[\d,]*(?:\.\d+)?)(?!\d)\s*(k|thousand|mm|m|million|bn|b|billion)?(?![a-z])/gi;
  for (const match of text.matchAll(pattern)) {
    const base = Number(match[1].replace(/,/g, ""));
    if (!Number.isFinite(base)) continue;
    found.push(base * (MULTIPLIERS[(match[2] ?? "").toLowerCase()] ?? 1));
  }
  return found;
}

/** The numbers a check uses: thresholds, close points, payment amounts and its action's amount. */
export function checkNumbers(check: Check): number[] {
  const terms = check.terms.flatMap((t) =>
    t.type === "metric"
      ? [t.threshold, ...(t.closeAt === undefined ? [] : [t.closeAt])]
      : t.where.flatMap((c) => (typeof c.value === "number" ? [c.value] : [])),
  );
  const amount = check.onBreak?.amount;
  return amount ? [...terms, "percent" in amount ? amount.percent : Number(amount.units)] : terms;
}

/**
 * Numbers in the check the member never wrote (a 15% drop may appear as -15;
 * 0 needs no source). The compiler may not make up limits: these make a check invalid.
 */
export function ungroundedNumbers(check: Check, text: string): number[] {
  const written = numbersIn(text);
  return checkNumbers(check).filter((n) => n !== 0 && !written.some((w) => Math.abs(w - Math.abs(n)) < 1e-9));
}

/** The tickers a check names (not "any"), with the coin its action swaps out of (the token it swaps into need not be held). */
export function checkCoins(check: Check): string[] {
  const coins = check.terms.flatMap((t) =>
    t.type === "metric"
      ? t.coin && t.coin !== ANY_COIN
        ? [t.coin]
        : []
      : t.where.flatMap((c) => (c.field === "token" && typeof c.value === "string" ? [c.value] : [])),
  );
  return [...new Set([...coins, ...(check.onBreak ? [check.onBreak.from] : [])])];
}

/** Tickers in the check that the treasury does not hold. */
export function unheldCoins(check: Check, held: ReadonlySet<string>): string[] {
  return checkCoins(check).filter((coin) => !held.has(coin));
}
