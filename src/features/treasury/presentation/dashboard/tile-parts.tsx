import type { ReactNode } from "react";

import { DitherArt } from "@/common/dither/dither-art";
import { cn } from "@/lib/utils";

import { formatPct } from "./format";

/** The small-caps label above a number: mono, 11px, wide tracking, dim. */
export const CAPS = "font-mono text-[11px] tracking-[0.08em] uppercase text-dim";

/** A caption over a mono number (the Tokens artboard's "data" style). */
export function Stat({
  label,
  children,
  align = "start",
  className,
  ...rest
}: { label: string; children: ReactNode; align?: "start" | "end"; className?: string } & { [data: `data-${string}`]: string }) {
  return (
    <div className={cn("flex flex-col gap-1", align === "end" && "items-end", className)} {...rest}>
      <span className={CAPS}>{label}</span>
      {children}
    </div>
  );
}

/** ▲ in green, ▼ in red, and dim text when there is no change to show. The percent is the size of the move. */
export function Delta({ pct, digits = 1, className, missing = "no 24h" }: { pct: number | null; digits?: number; className?: string; missing?: string }) {
  if (pct === null || !Number.isFinite(pct)) return <span className={cn("text-dim", className)}>{missing}</span>;
  const up = pct >= 0;
  return (
    <span className={cn(up ? "text-up" : "text-down", className)}>
      {up ? "▲" : "▼"} {formatPct(Math.abs(pct), { digits })}
    </span>
  );
}

/** A round coin mark: CoinGecko's image when there is one, else the first letters of the symbol. */
export function CoinMark({ label, imageUrl, size = 32 }: { label: string; imageUrl?: string | null; size?: 22 | 24 | 32 }) {
  const box = size === 32 ? "size-8 text-[10px]" : size === 24 ? "size-6 text-[9px]" : "size-[22px] text-[9px]";
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full border border-line-2 bg-raise font-mono font-medium text-foreground", box)} aria-hidden>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- CoinGecko CDN image; no next/image config
        <img src={imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
      ) : (
        label.slice(0, size === 32 ? 4 : 3).toUpperCase()
      )}
    </span>
  );
}

/** The card's corner art: a moving dithered diamond, orb or ring. */
export function CornerArt({ kind, size, className }: { kind: "warm-diamond" | "teal-orb" | "teal-ring"; size: number; className?: string }) {
  const looks = { "warm-diamond": ["diamond", "warm"], "teal-orb": ["orb", "teal"], "teal-ring": ["ring", "teal"] } as const;
  const [variant, tone] = looks[kind];
  return <DitherArt variant={variant} tone={tone} className={cn("absolute", className)} style={{ width: size, height: size }} />;
}

/** The radial colour that warms a card's top-right corner. */
export const GLOW = {
  warm: "rgba(255,90,38,0.16)",
  teal: "rgba(45,140,130,0.22)",
};

export function glowStyle(color: string | undefined, at = "100% 0%") {
  return color ? { background: `radial-gradient(ellipse 80% 70% at ${at}, ${color}, rgba(10,10,10,0) 70%), var(--card)` } : undefined;
}
