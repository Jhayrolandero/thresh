"use client";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { PreparedVote } from "../application/vote-on-draft";
import { planReview } from "../domain/review-plan";
import { BUTTON_LABEL, REVIEW_TITLE, reviewRows } from "../domain/vote-card";
import { Modal, ModalButtons, ModalRows } from "./card-modal";
import { BUTTON, PRIMARY, SECONDARY, TONE_COLOR } from "./vote-styles";

/**
 * The transaction before the wallet signs it, as a modal titled with the action: what it does, what the simulation says now,
 * and who pays the fee. A transaction that would fail gets one plain sentence, its raw error under "Technical details", and
 * no sign button: the next step is "Cancel this proposal" when this member may cancel, else just Close.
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
    <Modal title={REVIEW_TITLE[prepared.action]} busy={busy} onClose={onClose} data-vote-review="" data-simulation={simulation.ok ? "ok" : "failed"}>
      <ModalRows rows={reviewRows({ summary: prepared.summary, simulationOk: simulation.ok, unitsConsumed: simulation.unitsConsumed, feePayer: shortenAddress(prepared.feePayer) })} />
      {plan.lead && (
        <p data-vote-lead="" className="text-[13.5px] font-medium" style={{ color: TONE_COLOR.red }}>
          {plan.lead}
        </p>
      )}
      {!simulation.ok && (
        <details data-vote-technical="" className="text-[12px] text-dim">
          <summary className="cursor-pointer">Technical details</summary>
          <p className="mt-1 font-mono [overflow-wrap:anywhere]">{simulation.error}</p>
          {simulation.logs.length > 0 && <pre className="mt-1 max-h-40 overflow-auto bg-background p-2 text-[11px]">{simulation.logs.join("\n")}</pre>}
        </details>
      )}
      <ModalButtons>
        <button type="button" disabled={busy} onClick={onClose} className={cn(BUTTON, SECONDARY)}>
          {plan.canSign ? "Back" : "Close"}
        </button>
        {plan.offerCancel && (
          <button type="button" data-vote-cancel-proposal="" data-modal-primary="" disabled={busy} onClick={onCancelProposal} className={cn(BUTTON, PRIMARY)}>
            {BUTTON_LABEL.cancel}
          </button>
        )}
        {plan.canSign && (
          <button type="button" data-vote-sign="" data-modal-primary="" disabled={busy} onClick={onSign} className={cn(BUTTON, PRIMARY)}>
            {signing ? "Waiting for your wallet…" : "Sign with wallet"}
          </button>
        )}
      </ModalButtons>
    </Modal>
  );
}
