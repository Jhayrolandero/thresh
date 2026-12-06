import type { AddressCandidate } from "@/features/treasury/domain/address-candidates";
import type { HoldingsSummary } from "@/features/treasury/domain/holding";
import type { AccountInspection, SquadsActivity } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

import type { OnboardToolName } from "./onboarding";

/** Row labels in plain words (HFOnboard style). */
export const STEP_LABELS: Record<OnboardToolName, string> = {
  extract_candidates: "Looking for an address",
  inspect_solana_account: "Reading the account",
  squads_activity: "Checking for Squads activity",
  get_holdings: "Reading the balances",
  find_my_squads: "Reading your wallet",
  coin_market: "Reading coin prices",
  coin_news: "Reading coin news",
  market_overview: "Reading the market",
  treasury_transfers: "Reading recent payments",
  rule_status: "Checking the rules",
  holdings_breakdown: "Reading the coins held",
  alert_history: "Reading past alerts",
  vote_status: "Reading the votes",
  holding_liquidity: "Reading pool depth",
  suggest_rules: "Thinking of rules",
  compile_rule: "Turning your words into a rule",
  list_rules: "Reading the rules",
  draft_vote: "Drafting the vote",
};

const LAMPORTS_PER_SOL = 1_000_000_000;
const sol = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const price = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6, minimumFractionDigits: 2 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function describeCandidates(candidates: AddressCandidate[]): string {
  if (candidates.length === 0) return "no address found";
  const fromLink = candidates.some((c) => c.source === "squads_link") ? " (Squads link)" : "";
  if (candidates.length === 1) return `${shortenAddress(candidates[0].address)}${fromLink}`;
  return `${candidates.length} addresses${fromLink}`;
}

export function describeInspection(inspection: AccountInspection): string {
  switch (inspection.kind) {
    case "wallet":
      return `wallet · ${sol.format(inspection.lamports / LAMPORTS_PER_SOL)} SOL`;
    case "squads_multisig": {
      const m = inspection.multisig;
      if (!m) return "Squads multisig";
      const of = m.voterCount ?? m.memberCount;
      return `Squads multisig · ${m.threshold} of ${of}`;
    }
    case "token_mint":
      return "token mint";
    case "program":
      return "program";
    case "other_account":
      return "program-owned account";
    case "empty_account":
      return "no account here";
  }
}

export function describeActivity(activity: SquadsActivity): string {
  switch (activity.verdict) {
    case "vault":
      return `Squads vault of ${shortenAddress(activity.vaultOf!.multisig)}`;
    case "member":
      return "signs Squads votes: a member, not a vault";
    case "none":
      return activity.signaturesChecked === 0
        ? "no transactions yet"
        : `no Squads transactions in the last ${activity.signaturesChecked}`;
    case "unknown":
      // Say how far the check got: a partial read proves nothing either way.
      return activity.transactionsRead === 0
        ? "couldn't read its transactions"
        : `checked ${activity.transactionsRead} of ${activity.signaturesChecked}, couldn't read the rest`;
  }
}

/** The row of a coin_market call: "SOL $57.54 · -14.7% 24h", one coin per call is shown in full. */
export function describeCoinMarket(coins: { symbol: string; priceUsd: number; change24hPct: number | null }[], unresolved: number): string {
  const unsure = unresolved > 0 ? ` · ${unresolved} not matched` : "";
  if (coins.length === 0) return `no coin matched${unsure}`;
  if (coins.length > 1) return `${coins.length} coins priced${unsure}`;
  const [coin] = coins;
  const move = coin.change24hPct === null ? "" : ` · ${coin.change24hPct >= 0 ? "+" : ""}${coin.change24hPct.toFixed(1)}% 24h`;
  return `${coin.symbol} ${price.format(coin.priceUsd)}${move}${unsure}`;
}

export function describeNews(count: number): string {
  return count === 0 ? "no recent news" : `${count} ${count === 1 ? "headline" : "headlines"}`;
}

export function describeMarketOverview(totalMarketCapUsd: number, change24hPct: number | null): string {
  const cap = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 }).format(totalMarketCapUsd);
  return change24hPct === null ? `market cap ${cap}` : `market cap ${cap} · ${change24hPct >= 0 ? "+" : ""}${change24hPct.toFixed(1)}% 24h`;
}

export function describeTransfers(count: number, truncated: boolean): string {
  const found = count === 0 ? "no token transfers in 30 days" : `${count} token ${count === 1 ? "transfer" : "transfers"} in 30 days`;
  return truncated ? `${found} or more` : found;
}

export function describeRuleStatus(total: number, broken: number): string {
  if (total === 0) return "no rules";
  const rules = `${total} ${total === 1 ? "rule" : "rules"}`;
  return broken === 0 ? `${rules} · none broken` : `${rules} · ${broken} broken`;
}

export function describeBreakdown(coinCount: number, totalUsd: string): string {
  return `${coinCount} ${coinCount === 1 ? "coin" : "coins"} · ${totalUsd}`;
}

export function describeAlertHistory(count: number): string {
  return count === 0 ? "no alerts" : `${count} ${count === 1 ? "alert" : "alerts"}`;
}

export function describeVoteStatus(total: number, open: number): string {
  if (total === 0) return "no votes";
  const votes = `${total} ${total === 1 ? "vote" : "votes"}`;
  return open === 0 ? votes : `${votes} · ${open} open`;
}

export function describeLiquidity(coins: number): string {
  return `${coins} ${coins === 1 ? "coin" : "coins"} read`;
}

export function describeSuggestions(count: number): string {
  return count === 0 ? "no rule ideas" : `${count} rule ${count === 1 ? "idea" : "ideas"}`;
}

export function describeHoldings(summary: HoldingsSummary): string {
  const coins = `${summary.holdingCount} ${summary.holdingCount === 1 ? "coin" : "coins"}`;
  return `${coins} · ${usd.format(summary.totalValueUsd)}`;
}

/** The tools whose data is CoinGecko's: a failure there is CoinGecko's, not Solana's. */
const COINGECKO_TOOLS: ReadonlySet<OnboardToolName> = new Set([
  "get_holdings",
  "coin_market",
  "coin_news",
  "market_overview",
  "treasury_transfers",
  "holdings_breakdown",
  "holding_liquidity",
]);

export type FailureReason = "rate_limited" | "timed_out" | "failed";

/** Failure text for a row: generic on purpose (errors may not be shown raw). */
export function describeFailure(tool: OnboardToolName, reason: FailureReason): string {
  if (reason === "rate_limited") return "rate limited, try again";
  if (reason === "timed_out") return "ran out of time";
  if (tool === "compile_rule") return "couldn't read the rule";
  if (tool === "list_rules") return "couldn't read the rules";
  if (tool === "draft_vote") return "couldn't draft the vote";
  if (tool === "rule_status") return "couldn't read the rules";
  if (tool === "alert_history" || tool === "vote_status") return "couldn't read it";
  if (tool === "suggest_rules") return "couldn't write rule ideas";
  return COINGECKO_TOOLS.has(tool) ? "CoinGecko didn't answer" : "Solana didn't answer";
}

const RULE_TARGET_MAX = 36;

/** The short words beside a rule row: the rule as the member wrote it, cut to one line. */
export function describeRuleTarget(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > RULE_TARGET_MAX ? `${line.slice(0, RULE_TARGET_MAX - 1).trimEnd()}…` : line;
}

/** The compile_rule row's result: what became of the member's words. */
export function describeCompile(status: "compiled" | "unsupported" | "declined" | "invalid"): string {
  switch (status) {
    case "compiled":
      return "ready to add";
    case "unsupported":
      return "can't be checked yet";
    case "declined":
      return "not something Thresh does";
    case "invalid":
      return "couldn't be read";
  }
}

/** The list_rules row's result: how many rules, and how many are broken now. */
export function describeRules(rules: readonly { status: string }[]): string {
  if (rules.length === 0) return "no rules";
  const broken = rules.filter((rule) => rule.status === "broken").length;
  return `${rules.length} ${rules.length === 1 ? "rule" : "rules"} · ${broken} broken`;
}

/** The draft_vote row's result: the proposal's number, a suggestion (Level 1: nothing on chain), or that nothing was drafted. */
export function describeVote(
  outcome: { status: "refused" } | { status: "drafted" | "already_open"; draft: { transactionIndex: number } } | { status: "suggested" | "already_open"; suggestion: unknown },
): string {
  if (outcome.status === "refused") return "not drafted";
  if ("suggestion" in outcome) return `suggested · nothing on chain${outcome.status === "already_open" ? " · already suggested" : ""}`;
  return `vote #${outcome.draft.transactionIndex}${outcome.status === "already_open" ? " · already open" : ""}`;
}

/** The wallet row of a find_my_squads turn: "member of 3 Squads". */
export function describeMemberSquads(count: number, complete: boolean): string {
  const found = `member of ${count} ${count === 1 ? "Squad" : "Squads"}`;
  return complete ? found : `${found} · some reads failed`;
}
