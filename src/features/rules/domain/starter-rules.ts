import { allOf, metric, payments, type Check } from "./check";
import { ANY_COIN } from "./signals";
import type { RuleSnapshot } from "./snapshot";

export type StarterRule = { text: string; check: Check };

const COIN_CAP: StarterRule = {
  text: "No single coin above 40% of the treasury",
  check: allOf(metric({ signal: "coin_share", coin: ANY_COIN, op: "<=", threshold: 40 })),
};
const STABLE_FLOOR: StarterRule = {
  text: "Keep at least 30% in stablecoins",
  check: allOf(metric({ signal: "stable_share", op: ">=", threshold: 30 })),
};
const NEW_PAYEE: StarterRule = {
  text: "Flag payments to new addresses over $2,500",
  check: allOf(payments({ field: "amount_usd", op: ">", value: 2500 }, { field: "to_new_address", op: "=", value: true })),
};
const COIN_DROP: StarterRule = {
  text: "Tell us when a coin drops 15% in a day",
  check: allOf(metric({ signal: "coin_change", coin: ANY_COIN, window: "24h", op: ">", threshold: -15 })),
};
const BIG_PAYMENT: StarterRule = {
  text: "Flag any payment above $10,000",
  check: allOf(payments({ field: "amount_usd", op: ">", value: 10_000 })),
};

/**
 * Three or four starter rules, chosen from the snapshot alone: a coin cap when
 * a non-stable coin is the largest holding and above 40%, a stablecoin floor
 * when stablecoins are under 30%, and always new-payee and coin-drop rules; a
 * big-payment rule fills in when fewer than three apply.
 */
export function starterRules(snapshot: RuleSnapshot): StarterRule[] {
  const picks: StarterRule[] = [];
  if (snapshot.holdings.status === "ok" && snapshot.holdings.data.coins.length > 0) {
    const { coins, stableSharePct } = snapshot.holdings.data;
    if (!coins[0].stable && coins[0].sharePct > 40) picks.push(COIN_CAP);
    if (stableSharePct < 30) picks.push(STABLE_FLOOR);
  }
  picks.push(NEW_PAYEE, COIN_DROP);
  if (picks.length < 3) picks.push(BIG_PAYMENT);
  return picks;
}
