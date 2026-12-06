import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { suggestionLine } from "@/features/vote-drafts/domain/vote-suggestion";

import type { NewAlert } from "./alert";

export const DEFAULT_APP_BASE_URL = "http://localhost:3100";

/** The Alerts tab of a treasury in the app. */
export function alertsTabUrl(baseUrl: string, address: string, network: SolanaNetwork): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/t/${address}/alerts${network === "mainnet" ? "" : `?network=${network}`}`;
}

/**
 * What goes to the group, as plain text (no parse mode, so nothing needs escaping):
 * the title, the explanation, the vote (a link, or why there is none), the app
 * link, the source line and the CoinGecko credit. A group that follows several
 * treasuries gets the treasury's name as the first line (heading).
 */
export function telegramText(
  alert: Pick<NewAlert, "title" | "body" | "source" | "facts">,
  links: { voteUrl: string | null; alertsUrl: string; voteWarning?: string | null; heading?: string | null },
): string {
  const lines = [...(links.heading ? [links.heading] : []), alert.title, "", alert.body];
  const vote = alert.facts.kind === "rule_broken" ? alert.facts.vote : null;
  // Level 1: Thresh couldn't create it on chain; a member creates it from its page (never "Review the draft vote").
  if (vote && vote.status === "suggested") lines.push("", suggestionLine(vote.swap, links.voteUrl), ...(links.voteWarning ? [links.voteWarning] : []));
  else if (vote && vote.status !== "none" && links.voteUrl) lines.push("", `Review the draft vote${links.voteWarning ? ` (${links.voteWarning})` : ""}: ${links.voteUrl}`);
  else if (vote && vote.status === "none") lines.push("", `No vote was drafted: ${vote.reason}`);
  lines.push("", `All alerts: ${links.alertsUrl}`, "", alert.source, COINGECKO_ATTRIBUTION);
  return lines.join("\n");
}
