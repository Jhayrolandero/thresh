import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

/** What Thresh records about a person using it (one row per action in activity_events). */
export const ACTIVITY_ACTIONS = [
  "login",
  "watch",
  "rule_add",
  "rule_pause",
  "rule_resume",
  "rule_delete",
  "rename",
  "vote_draft",
  "telegram_link",
  "telegram_unlink",
  "ai_model_set",
  "ai_model_reset",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/** One action to record: who did it (a web wallet, a Telegram user, or both for a link), on which treasury, about what. */
export type ActivityInput = {
  action: ActivityAction;
  wallet?: string | null;
  telegramUserId?: number | null;
  treasury?: { id: string } | { address: string; network: SolanaNetwork } | null;
  detail?: string | null;
};

/** The longest detail kept: a rule's words, a new name. */
export const MAX_DETAIL = 200;

/** The filters of the Recent activity feed (Admin artboard). */
export const ACTIVITY_FILTERS = [
  { id: "all", label: "All", actions: ACTIVITY_ACTIONS },
  { id: "logins", label: "Logins", actions: ["login"] },
  { id: "rules", label: "Rules", actions: ["rule_add", "rule_pause", "rule_resume", "rule_delete"] },
  { id: "votes", label: "Votes", actions: ["vote_draft"] },
  { id: "telegram", label: "Telegram", actions: ["telegram_link", "telegram_unlink"] },
] as const satisfies readonly { id: string; label: string; actions: readonly ActivityAction[] }[];
export type ActivityFilterId = (typeof ACTIVITY_FILTERS)[number]["id"];

export function parseActivityFilter(raw: string | undefined): ActivityFilterId {
  return ACTIVITY_FILTERS.find((f) => f.id === raw)?.id ?? "all";
}

/** The feed shows at most this many events per page. */
export const ACTIVITY_PAGE_SIZE = 50;
/** A row expands to this many of the wallet's latest actions. */
export const LAST_ACTIONS_PER_USER = 5;

/** Actions that change a treasury: "Treasuries edited" counts the treasuries these touched. */
export const EDIT_ACTIONS: readonly ActivityAction[] = ["rule_add", "rule_pause", "rule_resume", "rule_delete", "rename"];

/** "Treasury 3AKL…3idi": how a treasury with no name is shown. */
export const treasuryName = (t: { label: string | null; address: string }): string => t.label ?? `Treasury ${shortenAddress(t.address)}`;

export type ActivityLineInput = { action: ActivityAction; detail: string | null; treasury: { label: string | null; address: string } | null };

/** The sentence of a feed row: "added a rule: Keep at least 30% in stablecoins". */
export function activityLine({ action, detail, treasury }: ActivityLineInput): string {
  const where = treasury ? treasuryName(treasury) : "a treasury";
  const withDetail = (lead: string) => (detail ? `${lead}: ${detail}` : lead);
  switch (action) {
    case "login":
      return "logged in";
    case "watch":
      return `watched ${where}`;
    case "rule_add":
      return withDetail("added a rule");
    case "rule_pause":
      return withDetail("paused a rule");
    case "rule_resume":
      return withDetail("resumed a rule");
    case "rule_delete":
      return withDetail("deleted a rule");
    case "rename":
      // The stored name is already the new one, so the old one is shown as the address it started from.
      return treasury && detail ? `renamed Treasury ${shortenAddress(treasury.address)} to ${detail}` : "renamed a treasury";
    case "vote_draft":
      return `drafted a vote on ${where}`;
    case "telegram_link":
      return "linked a Telegram group";
    case "telegram_unlink":
      return "unlinked a Telegram group";
    case "ai_model_set":
      return withDetail("switched an AI model");
    case "ai_model_reset":
      return withDetail("reset an AI model to .env");
  }
}

/** Who did it: the wallet short, or the Telegram user when no wallet is known. */
export function actorText(actor: { wallet: string | null; telegramUserId: number | null }): string {
  if (actor.wallet) return shortenAddress(actor.wallet);
  return actor.telegramUserId === null ? "—" : `Telegram ${actor.telegramUserId}`;
}
