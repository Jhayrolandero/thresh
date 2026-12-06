import type { VoteDraft } from "@/features/vote-drafts/domain/vote-draft";
import type { VoteSuggestion } from "@/features/vote-drafts/domain/vote-suggestion";

/**
 * Whether Thresh can draft Squads votes here (and why not), the votes it drafted that are still open, and the
 * suggestions a member may create (Level 1), by rule id.
 */
export type DraftingView = { available: true; drafts: Record<string, VoteDraft>; suggestions: Record<string, VoteSuggestion> } | { available: false; reason: string };

/** What a rule row shows under it: an open vote, or Thresh's suggestion (nothing on chain yet). */
export type ShownVote = { draft: VoteDraft; note?: string } | { suggestion: VoteSuggestion; note?: string; openCreate?: boolean };
/** A vote this row just drafted (or suggested), tied to the server data it was drafted against. */
export type LocalVote = ShownVote & { basis: DraftingView };

/**
 * The vote a rule row shows. The server's data decides; a vote the row just
 * drafted shows only until that data is refreshed, so a refresh that no
 * longer lists an open vote (it was voted, rejected or cancelled) clears the
 * card and frees "Draft a vote" without a remount. An open vote wins over a
 * suggestion (a member created it). Pure.
 */
export function shownVote(local: LocalVote | null, drafting: DraftingView, ruleId: string): ShownVote | null {
  if (local && local.basis === drafting) return "draft" in local ? { draft: local.draft, note: local.note } : { suggestion: local.suggestion, note: local.note, openCreate: local.openCreate };
  if (!drafting.available) return null;
  const open = drafting.drafts[ruleId];
  if (open) return { draft: open };
  const suggestion = drafting.suggestions[ruleId];
  return suggestion ? { suggestion } : null;
}
