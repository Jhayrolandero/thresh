/** The vote card's shared classes (the card, its modal and its buttons), copied from the approved vote flow design. */
export const CAP = "font-mono text-[11px] tracking-[0.08em] uppercase text-dim";
export const BUTTON = "inline-flex h-[38px] cursor-pointer items-center gap-1.5 border px-4 text-[14px] font-medium transition-colors disabled:cursor-not-allowed";
export const PRIMARY = "border-primary bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50";
export const SECONDARY = "border-border bg-card hover:border-line-2 hover:bg-raise disabled:opacity-50";
/** A button the member can't use right now: flat and grey, never the dimmed orange that reads as clickable. */
export const MUTED = "border-dashed border-border bg-transparent text-dim";
/** The pill, notice and bar colours of the design. */
export const TONE_COLOR = { muted: "#a1a1a1", orange: "#ff7a4f", green: "#2fd27a", red: "#e5484d", stale: "#ff5a26" } as const;
export const AMBER = "#e0b341";
