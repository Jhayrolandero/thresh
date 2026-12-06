import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { squadsProposalUrl, votePagePath } from "@/features/vote-drafts/domain/vote-draft";
import { CREATE_PROPOSAL_LABEL } from "@/features/vote-drafts/domain/vote-suggestion";

/** An inline button that opens a link (a plain url button: it works in groups, unlike web_app buttons). */
export type UrlButton = { text: string; url: string };

export type VoteLinkConfig = {
  /** Where the app lives (APP_BASE_URL). */
  appBaseUrl: string;
  /** The Mini App link registered in BotFather (t.me/<bot>/<app>); null when not set up. */
  miniAppUrl: string | null;
};

export const VOTE_BUTTON = "Vote";
export const SQUADS_BUTTON = "Open in Squads";

/**
 * Whether Telegram can open this link from a button: http(s) on a public
 * host. A local or private address (the localhost default when APP_BASE_URL
 * is unset) is left out, so a missing setting never makes a post fail.
 */
export function isPublicHttpUrl(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "0.0.0.0" || host === "::1" || !host.includes(".")) return false;
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!ip) return true;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return !(a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 0);
}

/** Link buttons as Telegram's reply_markup, in one row (Vote, Open in Squads); undefined when there are none. */
export function urlKeyboard(buttons: readonly UrlButton[] | undefined): { inline_keyboard: UrlButton[][] } | undefined {
  return buttons && buttons.length > 0 ? { inline_keyboard: [buttons.map((b) => ({ text: b.text, url: b.url }))] } : undefined;
}

/** The Mini App link that opens on this draft: Telegram hands startapp to the app as its start_param. */
export function miniAppVoteUrl(miniAppUrl: string, draftId: string): string {
  const url = new URL(miniAppUrl);
  url.searchParams.set("startapp", draftId);
  return url.toString();
}

/**
 * The button under a suggestion's message: "Create proposal", opening the suggestion's page (or the Mini App on it when one is
 * set up; both are the same target the text link had). Empty where Telegram can't open either link: the message then
 * carries the link in its text.
 */
export function suggestionButtons(config: VoteLinkConfig, suggestion: { suggestionId: string; address: string; network: SolanaNetwork }): UrlButton[] {
  const base = config.appBaseUrl.replace(/\/+$/, "");
  if (config.miniAppUrl) return [{ text: CREATE_PROPOSAL_LABEL, url: miniAppVoteUrl(config.miniAppUrl, suggestion.suggestionId) }];
  return isPublicHttpUrl(base) ? [{ text: CREATE_PROPOSAL_LABEL, url: `${base}${votePagePath(suggestion.address, suggestion.network, suggestion.suggestionId)}` }] : [];
}

/**
 * The buttons under a message that links a drafted vote: "Vote" (the vote
 * page, or the Mini App on that draft when one is set up) and "Open in
 * Squads" (mainnet only: app.squads.so has no devnet view). A button whose
 * link Telegram can't open is left out; the message's text link stays.
 */
export function voteButtons(config: VoteLinkConfig, vote: { draftId: string; address: string; network: SolanaNetwork }): UrlButton[] {
  const buttons: UrlButton[] = [];
  const base = config.appBaseUrl.replace(/\/+$/, "");
  if (config.miniAppUrl) buttons.push({ text: VOTE_BUTTON, url: miniAppVoteUrl(config.miniAppUrl, vote.draftId) });
  else if (isPublicHttpUrl(base)) buttons.push({ text: VOTE_BUTTON, url: `${base}${votePagePath(vote.address, vote.network, vote.draftId)}` });
  const squads = squadsProposalUrl(vote.network, vote.address);
  if (squads) buttons.push({ text: SQUADS_BUTTON, url: squads });
  return buttons;
}
