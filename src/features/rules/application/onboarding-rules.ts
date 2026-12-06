import type { Check } from "../domain/check";
import { checkFamilies } from "../domain/describe";
import { coinPricesOf } from "../domain/price-level";
import { evaluateCheck, type RuleCheck } from "../domain/evaluate";
import { sameCheck, type RuleAuthor } from "../domain/rule";
import type { Family } from "../domain/signals";
import type { RuleSnapshot } from "../domain/snapshot";
import type { StarterRule } from "../domain/starter-rules";
import { compiledOrRejected, type CompileResult } from "./compile-rule";

/** One rule card under Thresh's answer: tick it to save it with the treasury. */
export type RuleCard = {
  key: string;
  /** The rule in words: the member's own (from their message) or a starter rule's. */
  text: string;
  addedBy: RuleAuthor;
  fromMessage: boolean;
  /** null when the rule could not be compiled: the card explains why and cannot be ticked. */
  check: Check | null;
  preview: string | null;
  note: string | null;
  families: Family[];
  /** The check run on the treasury now ("Broken now" when broken). */
  result: RuleCheck | null;
  /** Why it cannot be saved (unsupported, declined or invalid). */
  reason: string | null;
};

export type Allocation = {
  /** The three largest coins. */
  slices: { symbol: string; sharePct: number }[];
  /** The rest, together. */
  restCount: number;
  restPct: number;
  /** What the bar is a share of. */
  totalValueUsd: number;
  coinCount: number;
  stableSharePct: number;
};

export type OnboardRules =
  | { status: "ok"; allocation: Allocation | null; cards: RuleCard[]; fetchedAt: number }
  | { status: "unavailable"; reason: string };

const ALLOCATION_SLICES = 3;

export function allocationOf(snapshot: RuleSnapshot): Allocation | null {
  if (snapshot.holdings.status !== "ok" || snapshot.holdings.data.coins.length === 0) return null;
  const coins = snapshot.holdings.data.coins;
  const slices = coins.slice(0, ALLOCATION_SLICES).map((c) => ({ symbol: c.symbol, sharePct: c.sharePct }));
  const rest = coins.slice(ALLOCATION_SLICES);
  const { totalValueUsd, stableSharePct, holdingCount } = snapshot.holdings.data;
  return { slices, restCount: rest.length, restPct: rest.reduce((sum, c) => sum + c.sharePct, 0), totalValueUsd, coinCount: holdingCount, stableSharePct };
}

function heldCoins(snapshot: RuleSnapshot): ReadonlySet<string> | null {
  return snapshot.holdings.status === "ok" ? new Set(snapshot.holdings.data.coins.map((c) => c.symbol)) : null;
}

/**
 * Pure: the cards after a watchable result. The member's own rules first
 * ("from your message", checked again against the coins the treasury holds),
 * then the given starter rules that say something different.
 */
export function buildOnboardRules(snapshot: RuleSnapshot, proposals: readonly CompileResult[], starters: readonly StarterRule[]): OnboardRules {
  const held = heldCoins(snapshot);
  const prices = coinPricesOf(snapshot);
  const own = proposals.map((p, i) => {
    const checked = p.status === "compiled" ? compiledOrRejected(p.text, p.check, { sourceText: null, heldCoins: held, prices, tradeIgnored: p.note !== null }) : p;
    return toCard(`message-${i}`, checked, "you", true, snapshot);
  });
  const ownChecks = own.flatMap((c) => (c.check ? [c.check] : []));
  const starterCards = starters
    .filter((s) => !ownChecks.some((check) => sameCheck(check, s.check)))
    .map((s, i) =>
      toCard(`starter-${i}`, compiledOrRejected(s.text, s.check, { sourceText: s.text, heldCoins: held, prices, tradeIgnored: false }), "thresh", false, snapshot),
    );
  return { status: "ok", allocation: allocationOf(snapshot), cards: [...own, ...starterCards], fetchedAt: snapshot.fetchedAt };
}

function toCard(key: string, result: CompileResult, addedBy: RuleAuthor, fromMessage: boolean, snapshot: RuleSnapshot): RuleCard {
  if (result.status !== "compiled") {
    return { key, text: result.text, addedBy, fromMessage, check: null, preview: null, note: null, families: [], result: null, reason: result.reason };
  }
  return {
    key,
    text: result.text,
    addedBy,
    fromMessage,
    check: result.check,
    preview: result.preview,
    note: result.note,
    families: checkFamilies(result.check),
    result: evaluateCheck(result.check, snapshot),
    reason: null,
  };
}
