"use client";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { PreparedCreateView } from "../application/create-proposal";
import { BUTTON, CAP, MUTED, PRIMARY, SECONDARY } from "./vote-styles";

/** The create before the wallet signs it: what it does, what it costs the member, its simulation. A failed simulation gets no sign button. */
export function CreateReview({ prepared, signing, busy, onSign, onClose }: { prepared: PreparedCreateView; signing: boolean; busy: boolean; onSign: () => void; onClose: () => void }) {
  const { simulation } = prepared;
  return (
    <div data-create-review="" data-simulation={simulation.ok ? "ok" : "failed"} className="flex flex-col gap-2 border border-line-2 bg-card px-3.5 py-3">
      <span className={CAP}>Review before signing</span>
      <p className="text-[13.5px] font-medium">{prepared.summary}</p>
      <p data-create-does="" className="text-[13px]">
        {prepared.does}
      </p>
      {prepared.cost && (
        <p data-create-cost="" className="text-[13px] font-medium text-accent-text">
          {prepared.cost}
        </p>
      )}
      <p className="font-mono text-[12px] text-muted-foreground">
        Paid by {shortenAddress(prepared.feePayer)} · simulated now: {simulation.ok ? `ok${simulation.unitsConsumed !== null ? ` · ${simulation.unitsConsumed.toLocaleString("en-US")} compute units` : ""}` : "failed"}
      </p>
      {!simulation.ok && (
        <>
          <p className="text-[13px] font-medium text-accent-text">This proposal would fail if sent now, so there is nothing to sign. Close and try again later.</p>
          <details data-create-technical="" className="text-[12px] text-dim">
            <summary className="cursor-pointer">Technical details</summary>
            <p className="mt-1 font-mono [overflow-wrap:anywhere]">{simulation.error}</p>
            {simulation.logs.length > 0 && <pre className="mt-1 max-h-40 overflow-auto bg-background p-2 text-[11px]">{simulation.logs.join("\n")}</pre>}
          </details>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {simulation.ok && (
          <button type="button" data-create-sign="" disabled={busy} onClick={onSign} className={cn(BUTTON, PRIMARY)}>
            {signing ? "Waiting for your wallet…" : "Sign with wallet"}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onClose} className={cn(BUTTON, simulation.ok ? SECONDARY : MUTED)}>
          {simulation.ok ? "Cancel" : "Close"}
        </button>
      </div>
    </div>
  );
}
