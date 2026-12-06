"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { ModalRow } from "../domain/vote-card";
import { TONE_COLOR } from "./vote-styles";

/** Where Tab goes inside a modal: wraps from the last control to the first and back, so focus never leaves it. */
export function nextFocusIndex(count: number, current: number, backwards: boolean): number {
  if (count === 0) return -1;
  if (current < 0 || current >= count) return backwards ? count - 1 : 0;
  return (current + (backwards ? count - 1 : 1)) % count;
}

const FOCUSABLE = 'button:not([disabled]), a[href], summary, input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The modal over the page that Create proposal and every review step use (vote flow design, Flow 3): a dimmed
 * backdrop, a titled box with a close x, the rows, and the buttons at the bottom right (in children). Focus goes in
 * when it opens, Tab stays inside, Esc closes it (not while a wallet is signing) and focus returns to what opened it.
 * It is drawn in place (position: fixed), not in a portal, so it renders the same on the server.
 */
export function Modal({ title, busy, onClose, children, ...rest }: { title: string; busy: boolean; onClose: () => void; children?: ReactNode } & Record<`data-${string}`, string | undefined>) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef({ busy, onClose });
  useEffect(() => {
    latest.current = { busy, onClose };
  });

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () => Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
    (controls().find((el) => el.hasAttribute("data-modal-primary")) ?? node).focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (latest.current.busy) return;
        event.stopPropagation();
        latest.current.onClose();
      } else if (event.key === "Tab") {
        const all = controls();
        const at = nextFocusIndex(all.length, all.indexOf(document.activeElement as HTMLElement), event.shiftKey);
        if (at >= 0) {
          event.preventDefault();
          all[at].focus();
        }
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      opener?.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-5" {...rest}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="flex w-full max-w-[440px] flex-col gap-4 border border-line-2 bg-[#111111] p-[22px] shadow-[0_20px_60px_rgba(0,0,0,0.6)] outline-none">
        <div className="flex items-center justify-between">
          <span className="text-[19px] font-semibold">{title}</span>
          <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="cursor-pointer text-[18px] text-dim hover:text-foreground disabled:cursor-not-allowed">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** The rows of a modal: a grey label on the left, the value on the right, a line between them. */
export function ModalRows({ rows }: { rows: ModalRow[] }) {
  return (
    <div className="flex flex-col border border-border">
      {rows.map((row, i) => (
        <div key={row.label} className={cn("flex justify-between gap-3 px-3.5 py-3 text-[14px]", i > 0 && "border-t border-border")}>
          <span className="text-muted-foreground">{row.label}</span>
          <span className="text-right [overflow-wrap:anywhere]" style={row.tone ? { color: TONE_COLOR[row.tone] } : undefined}>
            {row.value}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Buttons at the bottom right of a modal. */
export function ModalButtons({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2.5">{children}</div>;
}
