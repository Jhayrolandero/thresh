import { cn } from "@/lib/utils";

import type { RuleStatus } from "../domain/evaluate";

const PILL = "inline-flex h-[22px] items-center justify-self-start rounded-full border px-2 font-mono text-[11px] font-medium whitespace-nowrap";

export const STATUS_LABEL: Record<RuleStatus | "off", string> = {
  broken: "Broken",
  close: "Close",
  ok: "OK",
  unknown: "Unknown",
  off: "Off",
};

const PILL_STYLE: Record<RuleStatus | "off", string> = {
  broken: "border-primary bg-primary text-primary-foreground",
  close: "border-foreground text-foreground",
  ok: "border-input text-muted-foreground",
  unknown: "border-dashed border-input text-muted-foreground",
  off: "border-border text-dim",
};

/** Rules board status pill: Broken (filled orange), Close (light outline), OK, Unknown, Off. */
export function StatusPill({ status }: { status: RuleStatus | "off" }) {
  return (
    <span data-status={status} className={cn(PILL, PILL_STYLE[status])}>
      {STATUS_LABEL[status]}
    </span>
  );
}

const SEGMENTS = 20;
const FILL: Record<RuleStatus, string> = { broken: "bg-primary", close: "bg-foreground", ok: "bg-dim", unknown: "bg-dim" };

/** The board's arcade bar: 20 segments filled as far as the value has gone toward its limit. */
export function ClosenessBar({ status, ratio }: { status: RuleStatus | "off"; ratio: number | null }) {
  const filled = status === "off" || ratio === null ? 0 : Math.round(Math.max(0, Math.min(1, ratio)) * SEGMENTS);
  return (
    <div
      className="grid h-2.5 grid-cols-[repeat(20,1fr)] gap-0.5"
      role="img"
      aria-label={ratio === null || status === "off" ? "not checked" : `${Math.round(ratio * 100)}% of the way to the limit`}
    >
      {Array.from({ length: SEGMENTS }, (_, i) => (
        <div key={i} className={cn("rounded-[1px]", i < filled && status !== "off" ? FILL[status] : "bg-input")} />
      ))}
    </div>
  );
}
