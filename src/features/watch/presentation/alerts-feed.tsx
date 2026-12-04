"use client";

import { useState } from "react";

import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { cn } from "@/lib/utils";

import { ALERT_FILTERS, type AlertFilterId } from "../domain/alert";
import type { AlertView } from "../domain/alert-view";
import { AlertTimeline } from "./alert-card";
import { CheckedTick } from "./checked-tick";

const kindsOf = (id: AlertFilterId): readonly string[] => ALERT_FILTERS.find((f) => f.id === id)?.kinds ?? [];

/** HFAlerts' list: "All alerts" with the filters (All / Payments / Prices / Rules, with counts) and the timeline. */
export function AlertsFeed({ alerts, lastTickAt, pace }: { alerts: AlertView[]; lastTickAt: number | null; pace: string }) {
  const [filter, setFilter] = useState<AlertFilterId>("all");
  const count = (id: AlertFilterId) => alerts.filter((a) => kindsOf(id).includes(a.kind)).length;
  const shown = alerts.filter((a) => kindsOf(filter).includes(a.kind));

  return (
    <section className="mt-[22px] flex flex-col" data-alerts-feed="" aria-labelledby="alerts-title">
      <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
        <h2 id="alerts-title" className="text-base font-bold">
          All alerts
        </h2>
        <CheckedTick at={lastTickAt} className="font-mono text-xs text-dim" />
        <div className="ml-auto flex gap-1" role="tablist" aria-label="Filter alerts">
          {ALERT_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "rounded-md border px-2.5 py-[5px] text-[12.5px]",
                filter === f.id ? "border-input bg-secondary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label} <span className="font-mono">{count(f.id)}</span>
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p data-alerts-empty="" className="rounded-[10px] border border-border bg-card px-[18px] py-4 text-[13px] text-muted-foreground">
          {alerts.length === 0
            ? `Nothing yet. Thresh checks this treasury ${pace} and will post here when a payment goes out, a price moves a lot, or a rule breaks.`
            : "No alerts of this kind yet."}
        </p>
      ) : (
        <AlertTimeline alerts={shown} />
      )}
      <p className="mt-2 border-t border-border pt-5 text-xs text-dim">{COINGECKO_ATTRIBUTION}</p>
    </section>
  );
}
