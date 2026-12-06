import { cn } from "@/lib/utils";

import type { VoteSuggestion } from "../domain/vote-suggestion";
import type { CreatePanelState } from "./create-actions";
import { CreatePanel } from "./create-panel";
import type { CardRule } from "./vote-panel";

/**
 * A vote Thresh suggests but can't create on chain itself (Level 1), as the one card of the vote flow design: "Thresh
 * suggests", a "Suggested" pill until a member creates it, the swap in words, why, and Create proposal for a member with
 * Propose permission (a modal; they sign with their own wallet from a fresh quote). Nothing is on chain yet.
 * `openCreate`: the member just asked for it, so the Create proposal modal opens straight away (see CreatePanel).
 */
export function SuggestionCard({ suggestion, note, initial, rule, openCreate, className }: { suggestion: VoteSuggestion; note?: string; initial?: CreatePanelState; rule?: CardRule; openCreate?: boolean; className?: string }) {
  return (
    <section data-suggestion-card="" data-proposal-network={suggestion.network} className={cn("flex flex-col gap-2", className)}>
      <CreatePanel suggestion={suggestion} initial={initial} rule={rule} openCreate={openCreate} />
      {note && <p className="text-[12.5px] text-dim">{note}</p>}
    </section>
  );
}
