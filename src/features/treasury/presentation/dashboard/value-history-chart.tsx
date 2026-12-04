"use client";

import { useId, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { CAPS } from "./tile-parts";

export type RangeView =
  | { key: string; label: string; empty: true }
  | {
      key: string;
      label: string;
      empty: false;
      /** SVG points of the line and of the filled area, from chartPaths. */
      line: string;
      area: string;
      change: string;
      trend: "up" | "down";
      from: string;
      to: string;
      covers: string;
    };

/** The 7D / 30D / 90D chart. Everything is prepared on the server; this only picks which range shows. The line is green when value went up and red when it went down. */
export function ValueHistoryChart({ ranges, footer }: { ranges: RangeView[]; footer: ReactNode }) {
  const firstWithData = ranges.find((r) => !r.empty);
  const [selected, setSelected] = useState(ranges.find((r) => r.key === "30D" && !r.empty)?.key ?? firstWithData?.key ?? ranges[0].key);
  const pattern = useId();
  const current = ranges.find((r) => r.key === selected) ?? ranges[0];
  const color = !current.empty && current.trend === "down" ? "#ff4f6d" : "#2fd27a";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-3.5 p-5">
      <div className="flex items-center gap-3">
        <h2 className="text-[17px] font-medium">{current.label}</h2>
        <div className="flex-1" />
        <div role="group" aria-label="Range" className="flex border border-border">
          {ranges.map((r) => (
            <button
              key={r.key}
              type="button"
              aria-pressed={r.key === current.key}
              onClick={() => setSelected(r.key)}
              className={cn(
                "h-[26px] cursor-pointer px-2.5 font-mono text-[11px] transition-colors hover:bg-raise hover:text-foreground",
                r.key === current.key ? "bg-raise text-foreground" : "text-dim",
              )}
            >
              {r.key}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[13.5px] text-muted-foreground">Our estimate: today’s holdings at past prices.</p>
      {current.empty ? (
        <div className="grid h-[222px] place-items-center border border-dashed border-line-2 text-[13px] text-dim">No price history for this range.</div>
      ) : (
        <>
          <svg viewBox="0 0 400 100" preserveAspectRatio="none" className="block h-[170px] w-full" role="img" aria-label={`${current.label}: ${current.change}, ${current.from} to ${current.to}`}>
            <defs>
              <pattern id={pattern} width="2.7" height="4" patternUnits="userSpaceOnUse">
                <rect width="0.8" height="1.2" fill={color} opacity="0.45" />
              </pattern>
            </defs>
            <polygon points={current.area} fill={`url(#${pattern})`} />
            <polyline key={current.key} className="dash-draw" points={current.line} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="flex flex-wrap gap-7">
            <Metric label="Change">
              <span className={cn("font-mono text-[15px]", current.trend === "down" ? "text-down" : "text-up")}>
                {current.change === "—" ? "—" : `${current.trend === "down" ? "▼" : "▲"} ${current.change.replace(/^[+−-]/, "")}`}
              </span>
            </Metric>
            <Metric label="From">
              <span className="font-mono text-[15px]">{current.from}</span>
            </Metric>
            <Metric label="To">
              <span className="font-mono text-[15px]">{current.to}</span>
            </Metric>
            <Metric label="Covers">
              <span className="font-mono text-[15px] text-muted-foreground">{current.covers}</span>
            </Metric>
          </div>
        </>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-1.5">{footer}</div>
    </div>
  );
}

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className={CAPS}>{label}</span>
      {children}
    </div>
  );
}
