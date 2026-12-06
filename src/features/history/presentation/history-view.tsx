"use client";

import { useMemo, useState, useTransition } from "react";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { cn } from "@/lib/utils";

import type { HistoryPage } from "../application/get-history";
import { HISTORY_FILTERS, matchesFilter, type HistoryFilter, type HistoryRow, type Tone } from "../domain/history-row";
import { buildHistoryRows } from "../domain/history-rows";
import { mergeVotes } from "../domain/merge-votes";
import { loadOlderHistoryAction } from "./actions";

export const TRANSFERS_FAILED_LINE = "Couldn't load transfers right now.";
export const TRANSFERS_DEVNET_LINE = "Transfers aren't available on devnet, so this shows votes only.";

const TONE: Record<Tone, string> = {
  up: "text-up",
  down: "text-down",
  accent: "text-accent-text",
  neutral: "text-foreground",
  muted: "text-muted-foreground",
  dim: "text-dim",
};

const GRID = "grid grid-cols-[40px_minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_150px] items-center gap-4 px-5";

/** "Transaction history": the filters and one table of transfers and Squads votes, newest first; each row opens Solana Explorer. */
export function HistoryView({ address, network, initial }: { address: string; network: SolanaNetwork; initial: HistoryPage }) {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [legs, setLegs] = useState(initial.legs);
  const [votes, setVotes] = useState(initial.votes);
  const [next, setNext] = useState({ cursor: initial.nextCursor, windowStartMs: initial.windowStartMs });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();

  const rows = useMemo(() => buildHistoryRows({ legs, votes, treasury: { address, network } }).filter((r) => matchesFilter(r, filter)), [legs, votes, address, network, filter]);

  function loadOlder() {
    if (!next.cursor) return;
    const cursor = next.cursor;
    startLoading(async () => {
      const result = await loadOlderHistoryAction({ address, network, cursor, beforeMs: next.windowStartMs ?? undefined });
      if (!result.ok) return setLoadError(result.error);
      setLoadError(null);
      setLegs((current) => [...current, ...result.page.legs]);
      setVotes((current) => mergeVotes(current, result.page.votes));
      setNext({ cursor: result.page.nextCursor, windowStartMs: result.page.windowStartMs });
    });
  }

  const note = initial.transfers === "failed" ? TRANSFERS_FAILED_LINE : initial.transfers === "unavailable" ? TRANSFERS_DEVNET_LINE : null;

  return (
    <section className="flex flex-col gap-5" data-history="" aria-labelledby="history-title">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-70 flex-1">
          <h2 id="history-title" className="text-[22px] font-semibold">
            Transaction history
          </h2>
        </div>
        <div className="flex gap-2" role="group" aria-label="Filter transactions">
          {HISTORY_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "cursor-pointer border border-border px-3 py-1.5 text-[13px] text-muted-foreground",
                filter === f.id && "border-primary bg-primary/[0.08] text-accent-text",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {note && (
        <p className="text-[13px] text-muted-foreground" data-history-note="">
          {note}
        </p>
      )}

      <div className="overflow-x-auto border border-border bg-card">
        <div className="min-w-[760px]">
          <div className={cn(GRID, "py-3.5 font-mono text-xs tracking-[0.08em] text-dim")}>
            <span />
            <span>TX TYPE</span>
            <span>AMOUNT</span>
            <span>ADDRESS</span>
            <span>DATE</span>
          </div>
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
          {rows.length === 0 && (
            <p className="border-t border-border px-5 py-10 text-center text-[13.5px] text-muted-foreground" data-history-empty="">
              Nothing here yet.
            </p>
          )}
        </div>
      </div>

      {next.cursor && (
        <div className="flex items-center gap-3">
          <button type="button" onClick={loadOlder} disabled={loading} className="cursor-pointer text-[13px] text-accent-text hover:underline disabled:opacity-60" data-history-older="">
            {loading ? "Loading…" : "Load older"}
          </button>
          {loadError && <span className="text-[13px] text-muted-foreground">{loadError}</span>}
        </div>
      )}
    </section>
  );
}

function Row({ row }: { row: HistoryRow }) {
  return (
    <a href={row.href} target="_blank" rel="noopener noreferrer" className={cn(GRID, "border-t border-border py-[18px] hover:bg-raise")} data-history-row={row.kind}>
      <div className={cn("flex size-8 items-center justify-center border border-line-2 text-[15px]", TONE[row.iconTone])} aria-hidden>
        {row.icon}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className={cn("text-[15px]", TONE[row.titleTone])}>{row.title}</span>
        <span className="truncate text-[13px] text-dim">{row.detail}</span>
      </div>
      <span className={cn("font-mono text-sm", TONE[row.amountTone])}>{row.amount}</span>
      <span className="font-mono text-[13px] text-muted-foreground">{row.address}</span>
      <span className="font-mono text-[13px] text-muted-foreground">{row.date}</span>
    </a>
  );
}
