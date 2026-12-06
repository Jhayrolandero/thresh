"use client";

import { cn } from "@/lib/utils";

import type { PreparedCreateView } from "../application/create-proposal";
import { createRows } from "../domain/vote-card";
import { Modal, ModalButtons, ModalRows } from "./card-modal";
import { BUTTON, PRIMARY, SECONDARY, TONE_COLOR } from "./vote-styles";

/**
 * Create proposal, as a modal over the page (vote flow design, Flow 3): the swap, the price check, where the money moves from
 * and what the member pays now, then Back and Sign with wallet. A failed simulation gets no sign button, one plain sentence, and
 * its raw error under "Technical details".
 */
export function CreateReview({ prepared, signing, busy, onSign, onClose }: { prepared: PreparedCreateView; signing: boolean; busy: boolean; onSign: () => void; onClose: () => void }) {
  const { simulation } = prepared;
  return (
    <Modal title="Create proposal" busy={busy} onClose={onClose} data-create-review="" data-simulation={simulation.ok ? "ok" : "failed"}>
      <ModalRows rows={createRows({ swap: prepared.swapText, simulationOk: simulation.ok, threshold: prepared.threshold, costLamports: prepared.costLamports })} />
      {!simulation.ok && (
        <>
          <p className="text-[13.5px] font-medium" style={{ color: TONE_COLOR.red }}>
            This proposal would fail if sent now, so there is nothing to sign. Close and try again later.
          </p>
          <details data-create-technical="" className="text-[12px] text-dim">
            <summary className="cursor-pointer">Technical details</summary>
            <p className="mt-1 font-mono [overflow-wrap:anywhere]">{simulation.error}</p>
            {simulation.logs.length > 0 && <pre className="mt-1 max-h-40 overflow-auto bg-background p-2 text-[11px]">{simulation.logs.join("\n")}</pre>}
          </details>
        </>
      )}
      <ModalButtons>
        <button type="button" disabled={busy} onClick={onClose} className={cn(BUTTON, SECONDARY)}>
          {simulation.ok ? "Back" : "Close"}
        </button>
        {simulation.ok && (
          <button type="button" data-create-sign="" data-modal-primary="" disabled={busy} onClick={onSign} className={cn(BUTTON, PRIMARY)}>
            {signing ? "Waiting for your wallet…" : "Sign with wallet"}
          </button>
        )}
      </ModalButtons>
    </Modal>
  );
}
