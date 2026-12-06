"use client";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { PreparedVote } from "../application/vote-on-draft";
import { planReview } from "../domain/review-plan";
import { BUTTON, CAP, PRIMARY, SECONDARY } from "./vote-styles";

/**
 * The transaction before the wallet signs it: what it does, who pays, and its simulation. A transaction that
 * would fail gets one plain sentence, its raw error under "Technical details", and no sign button: the next
 * step is Cancel proposal when this member may cancel, else just Close.
 */
export function Review({
  prepared,
  isSwap,
  cancelAllowed,
  signing,
  busy,
  onSign,
  onCancelProposal,
  onClose,
}: {
  prepared: PreparedVote;
  /** The draft is a swap inside the vault (its memo names one). */
  isSwap: boolean;
  cancelAllowed: boolean;
  signing: boolean;
  busy: boolean;
  onSign: () => void;
  onCancelProposal: () => void;
  onClose: () => void;
}) {
  const { simulation } = prepared;
  const plan = planReview({ action: prepared.action, isSwap, simulationOk: simulation.ok, cancelAllowed });
  return (
    <div data-vote-review="" data-simulation={simulation.ok ? "ok" : "failed"} className="flex flex-col gap-2 border border-line-2 bg-card px-3.5 py-3">
      <span className={CAP}>Review before signing</span>
      <p className="text-[13.5px] font-medium">{prepared.summary}</p>
      {plan.lead && (
        <p data-vote-lead="" className="text-[13px] font-medium text-accent-text">
          {plan.lead}
        </p>
      )}
      <p className="font-mono text-[12px] text-muted-foreground">
        Fee paid by {shortenAddress(prepared.feePayer)} · simulated now: {simulation.ok ? `ok${simulation.unitsConsumed !== null ? ` · ${simulation.unitsConsumed.toLocaleString("en-US")} compute units` : ""}` : "failed"}
      </p>
      {!simulation.ok && (
        <details data-vote-technical="" className="text-[12px] text-dim">
          <summary className="cursor-pointer">Technical details</summary>
          <p className="mt-1 font-mono [overflow-wrap:anywhere]">{simulation.error}</p>
          {simulation.logs.length > 0 && <pre className="mt-1 max-h-40 overflow-auto bg-background p-2 text-[11px]">{simulation.logs.join("\n")}</pre>}
        </details>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {plan.canSign && (
          <button type="button" data-vote-sign="" disabled={busy} onClick={onSign} className={cn(BUTTON, PRIMARY)}>
            {signing ? "Waiting for your wallet…" : "Sign with wallet"}
          </button>
        )}
        {plan.offerCancel && (
          <button type="button" data-vote-cancel-proposal="" disabled={busy} onClick={onCancelProposal} className={cn(BUTTON, PRIMARY)}>
            Cancel proposal
          </button>
        )}
        <button type="button" disabled={busy} onClick={onClose} className={cn(BUTTON, SECONDARY)}>
          {plan.canSign ? "Cancel" : "Close"}
        </button>
      </div>
    </div>
  );
}
