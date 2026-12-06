"use client";

import { useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { STATE_PILL, type CardState, type Tone } from "../domain/vote-card";
import { AMBER, TONE_COLOR } from "./vote-styles";

/** A notice box: amber for an older reading, red for out of date, the pill's colour otherwise. */
export type CardNotice = { text: string; color: string };
export const amberNotice = (text: string): CardNotice => ({ text, color: AMBER });
export const toneNotice = (text: string, tone: Tone): CardNotice => ({ text, color: TONE_COLOR[tone] });

/**
 * The one card of the vote flow design, for every state: the kicker and the status pill, the title (the swap in
 * words), one line saying why, an optional notice, then the footer (votes on the left, the buttons you can use on
 * the right) and the Details fold. No step line, no hints, no inner panel. `data-*` go on the card.
 */
export function CardFrame({
  state,
  kicker,
  title,
  why,
  notice,
  left,
  right,
  details,
  below,
  className,
  titleHook,
  ...rest
}: {
  state: CardState;
  kicker: string;
  title: string;
  why: string | null;
  notice: CardNotice | null;
  left?: ReactNode;
  right?: ReactNode;
  details: ReactNode;
  /** Under the footer: the sent transaction, errors, the wallet-browser links, the open modal. */
  below?: ReactNode;
  className?: string;
  /** The data attribute the title carries (the vote page's e2e reads it). */
  titleHook?: Record<`data-${string}`, string>;
  "aria-busy"?: boolean;
} & Record<`data-${string}`, string | boolean | undefined>) {
  const pill = STATE_PILL[state];
  return (
    <section className={cn("flex flex-col gap-4 border border-border bg-card p-5", className)} {...rest}>
      <div className="flex items-center justify-between gap-2.5">
        <span className="font-mono text-[11px] tracking-[0.08em] text-accent-text">{kicker}</span>
        <span data-proposal-state="" className="inline-flex items-center rounded-full border px-2.5 py-1 font-mono text-[12px] whitespace-nowrap" style={{ borderColor: TONE_COLOR[pill.tone], color: TONE_COLOR[pill.tone] }}>
          {pill.word}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[21px] leading-snug font-semibold tracking-[-0.01em]" {...titleHook}>
          {title}
        </span>
        {why && <span className="text-[14px] leading-normal text-muted-foreground">{why}</span>}
      </div>
      {notice && (
        <div data-card-notice="" className="border px-3.5 py-3 text-[14px] leading-normal text-[#e5e5e5]" style={{ borderColor: notice.color, background: "rgba(255,255,255,0.03)" }}>
          {notice.text}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        {left}
        <div className="flex-1" />
        {right}
      </div>
      {details}
      {below}
    </section>
  );
}

/** The bars of "N of M approved": one per vote needed, green when approved, red when rejected. */
export function Seats({ seats }: { seats: ("green" | "red" | "empty")[] }) {
  return (
    <div className="flex gap-1.5" aria-hidden>
      {seats.map((seat, i) => (
        <span key={i} className="h-2 w-[30px]" style={{ background: seat === "empty" ? "#333333" : TONE_COLOR[seat] }} />
      ))}
    </div>
  );
}

/** "▸ Details (price time, links)": closed until opened. Its lines are mono, grey, behind a thin left rule. */
export function Details({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-card-details="" data-open={open ? "" : undefined} className="flex flex-col gap-2.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="cursor-pointer self-start font-mono text-[13px] text-muted-foreground hover:text-foreground">
        {open ? "▾ Hide details" : "▸ Details (price time, links)"}
      </button>
      {open && <div className="flex flex-col gap-1 border-l border-border pl-3.5 font-mono text-[13px] leading-[1.8] text-dim">{children}</div>}
    </div>
  );
}

export const detailLink = "text-accent-text hover:underline";
