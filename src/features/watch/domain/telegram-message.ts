import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { parseReading } from "@/features/vote-drafts/domain/vote-card";
import { NOTHING_TRADED_LINE, suggestionLine, suggestsLine } from "@/features/vote-drafts/domain/vote-suggestion";
import { formatPct } from "@/features/rules/domain/format";

import type { NewAlert, RuleFacts } from "./alert";

export const DEFAULT_APP_BASE_URL = "http://localhost:3100";

/** The Alerts tab of a treasury in the app. */
export function alertsTabUrl(baseUrl: string, address: string, network: SolanaNetwork): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/t/${address}/alerts${network === "mainnet" ? "" : `?network=${network}`}`;
}

/**
 * "Rule broken: SOL is 84.6% of the treasury. Your limit is 65%." (vote flow polish, 2026-12-06). Only for a share rule whose
 * alert carries its limit and whose reading is "<coin> <percent>"; any other rule keeps its own title and body. Pure.
 */
export function shareBrokenLine(facts: RuleFacts): string | null {
  const reading = parseReading(facts.now);
  if (facts.kind !== "rule_broken" || facts.limit === undefined || !reading) return null;
  return `Rule broken: ${reading.asset} is ${formatPct(reading.pct)} of the treasury. Your limit is ${formatPct(facts.limit)}.`;
}

/**
 * What goes to the group, as plain text (no parse mode, so nothing needs escaping):
 * the title, the explanation, the vote (a link, or why there is none), the app
 * link, the source line and the CoinGecko credit. A group that follows several
 * treasuries gets the treasury's name as the first line (heading).
 */
export function telegramText(
  alert: Pick<NewAlert, "title" | "body" | "source" | "facts">,
  links: { voteUrl: string | null; alertsUrl: string; voteWarning?: string | null; heading?: string | null; /** A "Create proposal" button carries the suggestion's link: the text needn't. */ createButton?: boolean },
): string {
  const share = alert.facts.kind === "rule_broken" ? shareBrokenLine(alert.facts) : null;
  const lines = [...(links.heading ? [links.heading] : []), ...(share ? [share] : [alert.title, "", alert.body])];
  const vote = alert.facts.kind === "rule_broken" ? alert.facts.vote : null;
  // Level 1: Thresh couldn't create it on chain; a member creates it from its page (never "Review the draft vote").
  if (vote && vote.status === "suggested" && share && vote.sell && vote.receive) {
    lines.push("", suggestsLine({ sell: vote.sell, receive: vote.receive }), "", NOTHING_TRADED_LINE, ...(links.voteWarning ? ["", links.voteWarning] : []), ...(!links.createButton && links.voteUrl ? ["", links.voteUrl] : []));
  } else if (vote && vote.status === "suggested") lines.push("", suggestionLine(vote.swap, links.voteUrl), ...(links.voteWarning ? [links.voteWarning] : []));
  else if (vote && vote.status !== "none" && links.voteUrl) lines.push("", `Review the draft vote${links.voteWarning ? ` (${links.voteWarning})` : ""}: ${links.voteUrl}`);
  else if (vote && vote.status === "none") lines.push("", `No vote was drafted: ${vote.reason}`);
  lines.push("", `All alerts: ${links.alertsUrl}`, "", alert.source, COINGECKO_ATTRIBUTION);
  return lines.join("\n");
}
