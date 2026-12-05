import type { HoldingsSnapshot } from "@/features/treasury/application/holdings-source";
import type { Holding } from "@/features/treasury/domain/holding";
import type { PoolDepth } from "@/features/treasury/domain/pool-depth";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { ALERT_KIND_LABEL } from "@/features/watch/domain/alert";
import { agoText } from "@/features/watch/domain/ago";
import type { AlertHistoryItem } from "@/features/watch/application/server-alerts";
import type { VoteStatusResult } from "@/features/vote-drafts/application/vote-status";

import { breakdownOf } from "../domain/holdings-breakdown";
import { liquidityCandidates, liquidityOf } from "../domain/liquidity-summary";
import type { OnboardStep, OnboardToolName } from "../domain/onboarding";
import { DEVNET_LIQUIDITY_LINE, DEVNET_MARKET_LABEL } from "../domain/onboarding-copy";
import { describeAlertHistory, describeBreakdown, describeLiquidity, describeVoteStatus } from "../domain/step-text";

export type TreasuryTarget = { address: string; network: SolanaNetwork };

/** What the treasury reads need: all optional, a read exists only when its dependency is wired. All are read-only. */
export type TreasuryReadDeps = {
  /** The treasury's holdings on its network (devnet balances valued at mainnet prices). The signal cancels it. */
  holdingsSnapshot?: (target: TreasuryTarget, signal: AbortSignal) => Promise<HoldingsSnapshot>;
  /** The pools of each holding, by token address (CoinGecko). */
  tokenPools?: (holdings: Holding[]) => Promise<Map<string, PoolDepth[]>>;
  /** The treasury's alerts since a time, newest first; null when it is not watched. */
  alertHistory?: (target: TreasuryTarget, sinceMs: number, limit: number) => Promise<AlertHistoryItem[] | null>;
  /** The votes Thresh drafted for the treasury, read from chain; null when it is not watched. */
  voteStatus?: (target: TreasuryTarget) => Promise<VoteStatusResult | null>;
};

type RowSpec = { id: string; tool: OnboardToolName; target?: string; by: OnboardStep["by"]; dataSource?: OnboardStep["dataSource"] };
type Track = <T>(row: RowSpec, run: () => Promise<T>, describe: (value: T) => string) => Promise<T>;

/** Alerts listed per call, and how far back they go unless the member asks for more. */
export const MAX_ALERTS = 10;
export const DEFAULT_ALERT_DAYS = 7;
export const MAX_ALERT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the group's own words are for the unwatched case: nothing stored, so nothing to say. */
const UNWATCHED = { skipped: "This treasury isn't watched, so Thresh has nothing stored for it." };

/**
 * The read-only treasury tools behind holdings_breakdown, alert_history, vote_status and holding_liquidity.
 * The session decides which treasury (the group's own, or the one the user wrote); these only read it.
 * A devnet treasury's coin numbers are labelled as mainnet prices.
 */
export function createTreasuryReads({ deps, track, now, signal }: { deps: TreasuryReadDeps; track: Track; now: () => number; signal: AbortSignal }) {
  const rowOf = (prefix: string, tool: OnboardToolName, { address, network }: TreasuryTarget, by: OnboardStep["by"], dataSource?: OnboardStep["dataSource"]): RowSpec => ({
    id: `${prefix}:${network}:${address}`,
    tool,
    target: shortenAddress(address),
    by,
    ...(dataSource ? { dataSource } : {}),
  });
  const marketLabel = (network: SolanaNetwork) => (network === "devnet" ? { label: DEVNET_MARKET_LABEL } : {});

  return {
    canBreakdown: deps.holdingsSnapshot !== undefined,
    canLiquidity: deps.holdingsSnapshot !== undefined && deps.tokenPools !== undefined,
    canAlertHistory: deps.alertHistory !== undefined,
    canVoteStatus: deps.voteStatus !== undefined,

    /** Per coin: amount, USD value, share of the total; the top ten and a count of the rest. */
    async holdingsBreakdown(target: TreasuryTarget, by: OnboardStep["by"]) {
      const read = deps.holdingsSnapshot;
      if (!read) return { refused: "Coin balances aren't available here." };
      const result = await track(
        rowOf("breakdown", "holdings_breakdown", target, by, "coingecko"),
        async () => breakdownOf(await read(target, signal)),
        (b) => describeBreakdown(b.coins.length + b.moreCount, b.totalValueUsd),
      );
      return {
        ...result,
        network: target.network,
        ...marketLabel(target.network),
        note: "Live numbers from this call, copy them as written (never calculate). Largest value first. moreCount coins are not listed.",
      };
    },

    /** Past alerts of the treasury with their stored explanations and times. */
    async alertHistory(target: TreasuryTarget, days: number | undefined, by: OnboardStep["by"]) {
      const read = deps.alertHistory;
      if (!read) return { refused: "Alert history isn't available here." };
      const windowDays = Math.min(MAX_ALERT_DAYS, Math.max(1, Math.round(days ?? DEFAULT_ALERT_DAYS)));
      const at = now();
      // Alert bodies carry CoinGecko figures (payments, prices): the row carries the credit.
      const found = await track(
        rowOf("alerts", "alert_history", target, by, "coingecko"),
        () => read(target, at - windowDays * DAY_MS, MAX_ALERTS),
        (alerts) => describeAlertHistory(alerts?.length ?? 0),
      );
      if (found === null) return UNWATCHED;
      return {
        windowDays,
        alerts: found.map((a) => ({ kind: ALERT_KIND_LABEL[a.kind], title: a.title, explanation: a.body, when: new Date(a.createdAt).toISOString(), ago: agoText(a.createdAt, at) })),
        note:
          found.length === 0
            ? `Thresh recorded no alerts for this treasury in the last ${windowDays} days: say so (it says nothing about what is not watched for).`
            : "Recorded alerts, newest first, each as Thresh stored it at the time shown: say when each happened, from this list only. Do not add details they do not state.",
      };
    },

    /** The votes Thresh drafted: rule, state now, approvals against the threshold, link. */
    async voteStatus(target: TreasuryTarget, by: OnboardStep["by"]) {
      const read = deps.voteStatus;
      if (!read) return { refused: "Vote status isn't available here." };
      const found = await track(
        rowOf("votes", "vote_status", target, by),
        () => read(target),
        (result) => describeVoteStatus(result?.votes.length ?? 0, result?.votes.filter((v) => v.status === "open").length ?? 0),
      );
      if (found === null) return UNWATCHED;
      const votes = found.votes.map((v) => ({
        rule: v.rule ?? "a rule that was deleted since",
        network: v.network,
        status: v.status,
        approvals: v.approvals === null || v.threshold === null ? "unknown" : `${v.approvals} of ${v.threshold}`,
        link: v.squadsLink ?? v.explorerLink,
        drafted: new Date(v.draftedAt).toISOString().slice(0, 10),
      }));
      const limits = [
        found.notChecked > 0
          ? `Only the newest ${found.votes.length + found.settledNotListed} of ${found.votes.length + found.settledNotListed + found.notChecked} votes were read: ${found.notChecked} older ones were not checked and could still be open. Never say there are no other open votes; say how many were not checked.`
          : null,
        found.settledNotListed > 0 ? `${found.settledNotListed} older finished votes are not listed.` : null,
      ].filter((line): line is string => line !== null);
      return {
        votes,
        ...(found.notChecked > 0 ? { notChecked: found.notChecked } : {}),
        note: [
          votes.length === 0
            ? "Thresh has drafted no votes for this treasury: say so."
            : 'Read from the chain now, newest first. Status "unknown" means the chain could not be read: say the status is unknown, never guess. Thresh only reads: it cannot approve, execute or cancel a vote.',
          ...limits,
        ].join(" "),
      };
    },

    /** Pool depth of the largest non-stable coins held (or the one named), by the dashboard's own pool read and estimate. */
    async holdingLiquidity(target: TreasuryTarget, coin: string | undefined, by: OnboardStep["by"]) {
      const snapshotOf = deps.holdingsSnapshot;
      const poolsOf = deps.tokenPools;
      if (!snapshotOf || !poolsOf) return { refused: "Pool depth isn't available here." };
      if (target.network !== "mainnet") {
        await track(rowOf("liquidity", "holding_liquidity", target, by), async () => DEVNET_LIQUIDITY_LINE, () => DEVNET_LIQUIDITY_LINE);
        return { skipped: DEVNET_LIQUIDITY_LINE };
      }
      const result = await track(
        rowOf(`liquidity${coin ? `:${coin.trim().toLowerCase()}` : ""}`, "holding_liquidity", target, by, "coingecko"),
        async () => {
          const picked = liquidityCandidates((await snapshotOf(target, signal)).holdings, target.network, coin);
          if (picked.holdings.length === 0) return { coins: [], note: picked.note ?? "The treasury holds no priced coin to read pools for." };
          return { coins: liquidityOf(picked.holdings, await poolsOf(picked.holdings)), note: picked.note };
        },
        (r) => describeLiquidity(r.coins.length),
      );
      return {
        coins: result.coins,
        note:
          result.note ??
          "Live numbers from this call, copy them as written. deepestPool is the largest pool CoinGecko lists for the coin; impactSellingAll is the dashboard's rough estimate for selling the whole position into it (amount / (2 x pool liquidity)), not a quote. A coin with no deepestPool has no pool data: say so. Never say how much could be sold at a given impact: it is not computed.",
      };
    },
  };
}
