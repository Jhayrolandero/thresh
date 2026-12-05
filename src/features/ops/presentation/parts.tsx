import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The shared pieces of the Admin artboard: section header, count tile, table card, chip, buttons. */

export const MONO_LABEL = "font-mono text-[11px] tracking-[0.08em] uppercase text-dim";

export function SectionShell({ title, description, action, children }: { title: string; description: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3.5" aria-label={title}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-1 flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-[-0.01em]">{title}</h2>
          <p className="text-[13.5px] text-muted-foreground">{description}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A section that could not be read: its own words, the rest of the page is unaffected. */
export function Unreadable({ title, description }: { title: string; description: ReactNode }) {
  return (
    <SectionShell title={title} description={description}>
      <div role="alert" data-unreadable="" className="border border-primary/45 bg-primary/10 px-4 py-3 text-[13.5px] text-accent-text">
        Couldn&apos;t read this. Reload the page to try again.
      </div>
    </SectionShell>
  );
}

export function SectionSkeleton({ title }: { title: string }) {
  return (
    <section className="flex flex-col gap-3.5" aria-label={title} aria-busy="true">
      <h2 className="text-lg font-semibold tracking-[-0.01em]">{title}</h2>
      <div className="t-shimmer h-28 w-full" />
    </section>
  );
}

export function TileGrid({ min = 180, children }: { min?: number; children: ReactNode }) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))` }}>
      {children}
    </div>
  );
}

export function StatTile({ label, value, sub, accent = false }: { label: string; value: ReactNode; sub?: string; accent?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 border border-border bg-card px-[18px] py-4 hover:border-line-2" data-stat={label}>
      <span className={cn(MONO_LABEL, accent && "text-accent-text")}>{label}</span>
      <span className={cn("text-[30px] leading-none font-semibold tracking-[-0.03em] tabular-nums", accent ? "text-accent-text" : "text-foreground")}>{value}</span>
      {sub && <span className="text-xs text-dim">{sub}</span>}
    </div>
  );
}

/** The bordered card every table sits in; scrolls sideways on a narrow screen. */
export function TableCard({ caption, minWidth, children }: { caption: string; minWidth: number; children: ReactNode }) {
  return (
    <div className="overflow-x-auto border border-border bg-card hover:border-line-2">
      <table className="w-full border-collapse" style={{ minWidth }}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export function Th({ children }: { children?: ReactNode }) {
  return (
    <th scope="col" className="border-b border-border px-3.5 py-2.5 text-left font-normal">
      <span className={MONO_LABEL}>{children}</span>
    </th>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn("h-11 border-b border-border px-3.5 align-middle text-[13.5px]", className)}>{children}</td>;
}

/** A mono figure in a cell: counts, times. */
export function Num({ children, muted = false, className }: { children: ReactNode; muted?: boolean; className?: string }) {
  return <span className={cn("font-mono text-[12.5px] tabular-nums", muted ? "text-dim" : "text-foreground", className)}>{children}</span>;
}

/** A row that says there is nothing to list. */
export function EmptyRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={columns} className="px-3.5 py-5 text-[13.5px] text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

const CHIP_STYLES = {
  plain: "border-border text-muted-foreground",
  set: "border-line-2 text-muted-foreground",
  warm: "border-primary/45 bg-primary/10 text-accent-text",
  solid: "border-primary bg-primary font-semibold text-primary-foreground",
} as const;
export type ChipTone = keyof typeof CHIP_STYLES;

export function Chip({ tone = "plain", children }: { tone?: ChipTone; children: ReactNode }) {
  return <span className={cn("inline-flex h-5 items-center border px-[7px] font-mono text-[10.5px] tracking-[0.06em] whitespace-nowrap uppercase", CHIP_STYLES[tone])}>{children}</span>;
}

/** The small button in a table row (the artboard's t-btn). */
export const ROW_BUTTON =
  "inline-flex h-[26px] cursor-pointer items-center justify-center border border-border bg-card px-2.5 text-xs whitespace-nowrap text-foreground transition-colors hover:border-line-2 hover:bg-[#1c1c1c] disabled:pointer-events-none disabled:opacity-50";
/** The orange button of a section header (the artboard's t-cta). */
export const CTA_BUTTON =
  "inline-flex h-9 cursor-pointer items-center justify-center border border-primary bg-primary px-4 text-[13px] font-semibold text-primary-foreground transition-colors hover:border-[#ff7347] hover:bg-[#ff7347] disabled:pointer-events-none disabled:opacity-50";
