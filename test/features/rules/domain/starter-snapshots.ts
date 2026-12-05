import type { RuleSnapshot } from "@/features/rules/domain/snapshot";

import { coin, snapshot } from "./snapshot-builder";

/** The same snapshot with another total value (the builder's is $10,000). */
export function withTotal(s: RuleSnapshot, totalValueUsd: number): RuleSnapshot {
  if (s.holdings.status !== "ok") return s;
  return { ...s, holdings: { ...s.holdings, data: { ...s.holdings.data, totalValueUsd } } };
}

/** Like Jito's treasury: mostly JTO, the rest JitoSOL, no stablecoins, about $2.6M. */
export const JITO_LIKE = withTotal(snapshot({ coins: [coin({ symbol: "JTO", sharePct: 83 }), coin({ symbol: "JITOSOL", sharePct: 17 })] }), 2_600_000);
/** Only stablecoins, $10,000. */
export const ALL_STABLE = snapshot({ coins: [coin({ symbol: "USDC", sharePct: 70, stable: true }), coin({ symbol: "USDT", sharePct: 30, stable: true })] });
/** A small mixed treasury: $3,000, 60% SOL. */
export const SMALL = withTotal(snapshot({ coins: [coin({ symbol: "SOL", sharePct: 60 }), coin({ symbol: "USDC", sharePct: 40, stable: true })] }), 3_000);
/** Holdings could not be read. */
export const NO_HOLDINGS: RuleSnapshot = { ...snapshot({}), holdings: { status: "unknown", reason: "x" } };
