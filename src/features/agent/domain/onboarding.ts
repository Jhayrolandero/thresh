/**
 * Chat result types: what the agent tells the page after a message. The kind
 * always comes from tool results (classify-onboarding), never from the model;
 * the model only writes the answer text.
 */
import type { AccountKind, SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** The agent's display name in user-facing copy (user decision, 2026-12-04). */
export const AGENT_NAME = "Thresh";

/** thresh_wallet: the address is Thresh's own proposer key, decided from the address itself, never from an inspection. */
export type OnboardKind = "not_an_address" | "thresh_wallet" | AccountKind;

export type OnboardResult = {
  kind: OnboardKind;
  /** The account the kind describes. */
  address?: string;
  /** For a Squads multisig: its vault 0, the address to watch. */
  vaultAddress?: string;
  network?: SolanaNetwork;
  /** One line for the user. Written by the model when it answered with all the evidence, from the checks otherwise. */
  summary: string;
};

export const ONBOARD_TOOLS = [
  "extract_candidates",
  "inspect_solana_account",
  "squads_activity",
  "get_holdings",
  "find_my_squads",
  "coin_market",
  "coin_news",
  "market_overview",
  "treasury_transfers",
  "rule_status",
  "holdings_breakdown",
  "alert_history",
  "vote_status",
  "holding_liquidity",
  "suggest_rules",
  "compile_rule",
  "list_rules",
  "draft_vote",
] as const;
export type OnboardToolName = (typeof ONBOARD_TOOLS)[number];

/**
 * The tools that read nothing about an address: they compile a rule, list the rules or draft a vote. They get a work row like
 * the others, but they never take part in deciding what an address is (a turn with only these rows is still a plain answer).
 */
export const ACTION_TOOLS: ReadonlySet<OnboardToolName> = new Set<OnboardToolName>(["compile_rule", "list_rules", "draft_vote"]);

export type StepStatus = "running" | "done" | "failed";

/** One row per tool call, streamed while it runs. */
export type OnboardStep = {
  /** Stable per tool + input, so updates replace the row. */
  id: string;
  tool: OnboardToolName;
  /** Plain words, e.g. "Reading the account". */
  label: string;
  /** Short context next to the label, e.g. "GAdn…bJA2 · mainnet". */
  target?: string;
  status: StepStatus;
  /** Short result, e.g. "wallet · 1.02 SOL". */
  detail?: string;
  ms?: number;
  /** Who started it: the model ("agent") or the deterministic checks. */
  by: "agent" | "checks";
  /** Set when the row shows third-party data that needs attribution. */
  dataSource?: "coingecko";
};

/**
 * Tools whose rows answer a question and say nothing about what an address is: a turn where only
 * these ran (and the message has no address) is a plain answer, with no kind to decide.
 */
export const QUESTION_TOOLS: ReadonlySet<OnboardToolName> = new Set<OnboardToolName>([
  "coin_market",
  "coin_news",
  "market_overview",
  "rule_status",
  "holdings_breakdown",
  "alert_history",
  "vote_status",
  "holding_liquidity",
  "suggest_rules",
]);

/** True when a CoinGecko reading finished in these steps: the answer then carries the CoinGecko credit. Decided from the steps that ran, never from the model's words. */
export function usedCoinGecko(steps: readonly OnboardStep[]): boolean {
  return steps.some((step) => step.dataSource === "coingecko" && step.status === "done");
}

const CREDIT_NOUNS: Partial<Record<OnboardToolName, string>> = {
  get_holdings: "wallet balances",
  coin_market: "prices",
  coin_news: "news",
  market_overview: "market numbers",
  treasury_transfers: "transfers",
  rule_status: "rule readings",
  holdings_breakdown: "coin balances",
  alert_history: "alert figures",
  holding_liquidity: "pool depth",
  suggest_rules: "rule readings",
};

/** What the CoinGecko credit line says the data was ("wallet balances, prices"), from the readings that finished. */
export function coinGeckoUses(steps: readonly OnboardStep[]): string {
  const nouns = steps.flatMap((s) => (s.dataSource === "coingecko" && s.status === "done" && CREDIT_NOUNS[s.tool] ? [CREDIT_NOUNS[s.tool]!] : []));
  return [...new Set(nouns)].join(", ");
}

export type OnboardOutcome = {
  /** null when a check failed and the kind could not be decided. */
  result: OnboardResult | null;
  /** With a null result: why it could not be decided, in one line for the user. */
  undecidedLine?: string;
  /**
   * A turn where no tool ran (a plain question): the model's answer, or the
   * offline line. Replaces whatever text was streamed. Address turns carry
   * their answer in result.summary instead.
   */
  reply?: string;
  /** "offline": the model failed or timed out; the checks ran without it. */
  agent: "answered" | "offline";
};

/**
 * A turn that ended without an answer the user can use: the checks could not decide (undecided), or the model was
 * offline and no kind was found. The side chat ends it in an error card with Retry, and saves it as failed, so a
 * reload shows what the screen showed and Retry replaces it.
 */
export function isRetryableOutcome(outcome: OnboardOutcome | null): boolean {
  return outcome !== null && outcome.result === null && (outcome.undecidedLine !== undefined || outcome.agent === "offline");
}

export type WatchTarget = { address: string; network: SolanaNetwork };

/** Where "Watch this treasury" goes: the wallet itself, or a multisig's vault. Null when there is nothing to watch. */
export function watchTarget(result: OnboardResult | null): WatchTarget | null {
  if (!result) return null;
  const network = result.network ?? "mainnet";
  if (result.kind === "wallet" && result.address) return { address: result.address, network };
  if (result.kind === "squads_multisig" && result.vaultAddress) return { address: result.vaultAddress, network };
  return null;
}

/** How a result is saved when it is watched: a wallet, or a Squads multisig's vault (with the multisig). */
export function watchedAs(result: OnboardResult): { kind: "wallet" | "squads_vault"; multisigAddress: string | null } {
  return result.kind === "squads_multisig" && result.address
    ? { kind: "squads_vault", multisigAddress: result.address }
    : { kind: "wallet", multisigAddress: null };
}

/** The treasury page for a target; devnet treasuries carry ?network=devnet. */
export function watchHref(target: WatchTarget): string {
  const path = `/t/${target.address}`;
  return target.network === "mainnet" ? path : `${path}?network=${target.network}`;
}
