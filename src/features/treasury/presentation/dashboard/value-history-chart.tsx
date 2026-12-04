"use client";

import { TrendingUpIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type RangeView = {
  key: string;
  label: string;
  /** SVG points of the line and of the filled area, from chartPaths. */
  line: string;
  area: string;
  change: string;
  trend: "up" | "down";
  /** "$3.1M → $3.3M". */
  span: string;
  coverage: string;
};

/** The 7D / 30D / 90D chart. Everything is prepared on the server; this only picks which range shows. */
export function ValueHistoryChart({ ranges, footer }: { ranges: RangeView[]; footer: ReactNode }) {
  const [selected, setSelected] = useState(ranges.find((r) => r.key === "30D")?.key ?? ranges[0].key);
  const gradient = useId();
  const pattern = useId();
  const current = ranges.find((r) => r.key === selected) ?? ranges[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2">
        <TrendingUpIcon className="size-3.5 text-dim" strokeWidth={1.75} aria-hidden />
        <h2 className="text-xs font-medium text-muted-foreground">{current.label}</h2>
        <div role="group" aria-label="Range" className="ml-auto flex gap-0.5">
          {ranges.map((r) => (
            <button
              key={r.key}
              type="button"
              aria-pressed={r.key === current.key}
              onClick={() => setSelected(r.key)}
              className={cn(
                "rounded px-[7px] py-[3px] font-mono text-[11px] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                r.key === current.key ? "border border-input bg-secondary text-foreground" : "border border-transparent text-dim hover:text-foreground",
              )}
            >
              {r.key}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-[90px] flex-1">
        <svg
          viewBox="0 0 400 100"
          preserveAspectRatio="none"
          className="block size-full overflow-visible"
          role="img"
          aria-label={`${current.label}: ${current.change}, ${current.span}`}
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#FF7A1A" stopOpacity=".35" />
              <stop offset="1" stopColor="#FF7A1A" stopOpacity="0" />
            </linearGradient>
            <pattern id={pattern} width="3" height="3" patternUnits="userSpaceOnUse">
              <rect width="1" height="1" fill="#FF7A1A" opacity=".5" />
            </pattern>
          </defs>
          <polygon points={current.area} fill={`url(#${gradient})`} />
          <polygon points={current.area} fill={`url(#${pattern})`} />
          <polyline
            key={current.key}
            className="dash-draw"
            points={current.line}
            fill="none"
            stroke="#FF7A1A"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 text-[12.5px]">
        <span className={cn("font-mono", current.trend === "up" ? "text-primary" : "text-muted-foreground")}>{current.change}</span>
        <span className="font-mono text-muted-foreground">{current.span}</span>
        <span className="text-dim">{current.coverage}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">{footer}</div>
    </div>
  );
}
