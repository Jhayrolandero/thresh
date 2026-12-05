import { isNewAlert } from "@/features/watch/domain/alert";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { addressOptions, coinOptions, ruleOptions, type ChatContext, type MentionOptions } from "../domain/side-chat";

/** Giving up on one source: the page and its numbers must not wait on a slow read for this. */
export const CONTEXT_READ_TIMEOUT_MS = 8_000;

type Target = { address: string; network: SolanaNetwork };

/**
 * The reads behind the panel's context line and the @ menu: the same sources the page and the agent's tools use.
 * A reader that has nothing honest to say returns null (not watched, devnet, no data).
 */
export type ContextReaders = {
  /** The dashboard's own holdings read (cached for a minute with the page). */
  holdings(target: Target): Promise<{ totalValueUsd: number; holdings: { symbol: string | null; valueUsd: number | null }[] }>;
  /** The treasury's rules, checked now (list_rules); null when it is not watched here. */
  rules(target: Target): Promise<{ id: string; text: string; status: string }[] | null>;
  /** The alerts the Alerts tab lists; null when it is not watched here. */
  alerts(target: Target): Promise<{ createdAt: number }[] | null>;
  /** The 30-day transfers the dashboard reads; null when there are none to read (devnet). */
  transfers(target: Target): Promise<{ direction: "in" | "out"; fromAddress: string; toAddress: string; blockTimestamp: string }[] | null>;
};

export type ChatContextView = { context: ChatContext; mentions: MentionOptions };

/** One read, or null when it fails or takes too long. */
async function attempt<T>(read: () => Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([read(), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the panel knows about the page: total value, broken rules and new alerts for the "I see what you see" line,
 * and the coins, rules and addresses the @ menu offers. Every piece that could not be read honestly is null or empty.
 */
export async function readChatContext(readers: ContextReaders, target: Target, nowMs: number, timeoutMs = CONTEXT_READ_TIMEOUT_MS): Promise<ChatContextView> {
  const [holdings, rules, alerts, transfers] = await Promise.all([
    attempt(() => readers.holdings(target), timeoutMs),
    attempt(() => readers.rules(target), timeoutMs),
    attempt(() => readers.alerts(target), timeoutMs),
    attempt(() => readers.transfers(target), timeoutMs),
  ]);
  return {
    context: {
      totalValueUsd: holdings?.totalValueUsd ?? null,
      brokenRules: rules ? rules.filter((rule) => rule.status === "broken").length : null,
      newAlerts: alerts ? alerts.filter((alert) => isNewAlert(alert.createdAt, nowMs)).length : null,
    },
    mentions: {
      coins: holdings ? coinOptions(holdings.holdings) : [],
      rules: rules ? ruleOptions(rules) : [],
      addresses: transfers ? addressOptions(transfers, target.address) : [],
    },
  };
}
