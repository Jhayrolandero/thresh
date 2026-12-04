import type { VoteDraft } from "@/features/vote-drafts/domain/vote-draft";

/** Whether Thresh can draft Squads votes here (and why not), and the votes it drafted that are still open, by rule id. */
export type DraftingView = { available: true; drafts: Record<string, VoteDraft> } | { available: false; reason: string };

export type ShownVote = { draft: VoteDraft; note?: string };
/** A vote this row just drafted, tied to the server data it was drafted against. */
export type LocalVote = ShownVote & { basis: DraftingView };

/**
 * The vote a rule row shows. The server's data decides; a vote the row just
 * drafted shows only until that data is refreshed, so a refresh that no
 * longer lists an open vote (it was voted, rejected or cancelled) clears the
 * card and frees "Draft a vote" without a remount. Pure.
 */
export function shownVote(local: LocalVote | null, drafting: DraftingView, ruleId: string): ShownVote | null {
  if (local && local.basis === drafting) return { draft: local.draft, note: local.note };
  const open = drafting.available ? drafting.drafts[ruleId] : undefined;
  return open ? { draft: open } : null;
}
