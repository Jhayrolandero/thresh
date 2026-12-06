"use client";

import { useState } from "react";
import { DatabaseIcon } from "lucide-react";

import { DitherArt } from "@/common/dither/dither-art";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { cn } from "@/lib/utils";

import { ALERT_FILTERS, type AlertFilterId } from "../domain/alert";
import type { AlertView } from "../domain/alert-view";
import { AlertTimeline } from "./alert-card";
import { CheckedTick } from "./checked-tick";

const kindsOf = (id: AlertFilterId): readonly string[] => ALERT_FILTERS.find((f) => f.id === id)?.kinds ?? [];

/** "All alerts" with the filters (All / Payments / Prices / Rules, with counts) and a card per alert. */
export function AlertsFeed({ alerts, lastTickAt, pace }: { alerts: AlertView[]; lastTickAt: number | null; pace: string }) {
  const [filter, setFilter] = useState<AlertFilterId>("all");
  const count = (id: AlertFilterId) => alerts.filter((a) => kindsOf(id).includes(a.kind)).length;
  const shown = alerts.filter((a) => kindsOf(filter).includes(a.kind));

  return (
    <section className="flex flex-col gap-5" data-alerts-feed="" aria-labelledby="alerts-title">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-1 flex-col gap-1">
          <h2 id="alerts-title" className="text-lg font-semibold">
            All alerts
          </h2>
          <p className="text-[13.5px] text-muted-foreground">
            Payments out, big price moves and broken rules. <CheckedTick at={lastTickAt} className="font-mono text-xs text-dim" />
          </p>
        </div>
        <div className="flex border border-border" role="tablist" aria-label="Filter alerts">
          {ALERT_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "h-8 px-3.5 text-[13px] transition-colors",
                filter === f.id ? "bg-raise text-foreground" : "text-muted-foreground hover:bg-raise hover:text-foreground",
              )}
            >
              {f.label} <span className="font-mono">{count(f.id)}</span>
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <div data-alerts-empty="" className="flex flex-col items-center gap-3 border border-dashed border-line-2 px-6 py-14 text-center">
          <DitherArt variant="orb" tone="warm" className="opacity-80" style={{ position: "relative", width: 72, height: 72 }} />
          <p className="text-[15px] font-medium">{alerts.length === 0 ? "Nothing yet." : "No alerts of this kind yet."}</p>
          <p className="max-w-[460px] text-[13.5px] text-muted-foreground">
            Thresh checks this treasury {pace} and will post here when a payment goes out, a price moves a lot, or a rule breaks.
          </p>
        </div>
      ) : (
        <AlertTimeline alerts={shown} />
      )}
      <p className="flex items-center gap-1.5 text-[12.5px] text-dim">
        <DatabaseIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden />
        {COINGECKO_ATTRIBUTION}
      </p>
    </section>
  );
}
