import { TriangleAlertIcon } from "lucide-react";

import { DitherArt } from "@/common/dither/dither-art";
import { cn } from "@/lib/utils";

import { quoteTime } from "../domain/swap-plan";
import { MAINNET_VOTE_WARNING } from "../domain/vote-draft";
import { SUGGESTED_PILL, SUGGESTS_HEADING, type VoteSuggestion } from "../domain/vote-suggestion";
import type { CreatePanelState } from "./create-actions";
import { CreatePanel } from "./create-panel";

const CAP = "font-mono text-[11px] tracking-[0.08em] uppercase text-dim";

/**
 * A vote Thresh suggests but can't create on chain itself (Level 1, brief 2026-12-06), in the proposal card's
 * layout: "Thresh suggests" (not "Squads proposal") and a "Suggested" pill until a member creates it, the swap as
 * quoted then, the memo, and the create panel: a member with Propose permission creates it with their own wallet
 * from a fresh quote. Nothing is on chain yet.
 */
export function SuggestionCard({ suggestion, note, initial, className }: { suggestion: VoteSuggestion; note?: string; initial?: CreatePanelState; className?: string }) {
  const mainnet = suggestion.network === "mainnet";
  return (
    <section data-suggestion-card="" data-proposal-network={suggestion.network} className={cn("relative flex flex-col gap-3 overflow-hidden border border-border bg-card p-5", className)}>
      <DitherArt variant="ring" tone="teal" className="absolute" style={{ width: 120, height: 120, top: 70, right: -44 }} />
      <div className="relative flex flex-col gap-1.5">
        <span className={CAP}>
          {SUGGESTS_HEADING} · {suggestion.network}
        </span>
        <span className="text-[15.5px] leading-snug font-semibold">
          Swap inside the vault: sell {suggestion.sell} for ~{suggestion.receive}
        </span>
      </div>
      <div className="relative flex flex-col gap-3">
        {mainnet && (
          <p data-mainnet-warning="" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent-text">
            <TriangleAlertIcon className="size-3.5" aria-hidden />
            {MAINNET_VOTE_WARNING}
          </p>
        )}
        <p className="text-[13.5px] text-muted-foreground [overflow-wrap:anywhere]">{suggestion.memo}</p>
        <div className="flex flex-wrap items-center gap-4 border border-border bg-raise px-3.5 py-3">
          <span data-proposal-state="" className="inline-flex h-[22px] items-center rounded-full border border-line-2 px-2.5 font-mono text-[11px] text-foreground">
            {SUGGESTED_PILL}
          </span>
          <span className="text-[12.5px] text-dim">Nothing is on chain yet.</span>
        </div>
        <p data-quote-time="" className="text-[12.5px] text-dim">
          Jupiter quote {quoteTime(suggestion.quotedAt)}: creating it takes a fresh quote and route.
        </p>
        <CreatePanel suggestionId={suggestion.suggestionId} initial={initial} />
        <p className="text-[12.5px] text-dim">
          {note ? `${note} ` : ""}Thresh can&apos;t create this proposal on this Squad itself. A member with Propose permission creates it with their own wallet (they pay the deposit and fee); then members vote on it here or in Squads.
        </p>
      </div>
    </section>
  );
}
