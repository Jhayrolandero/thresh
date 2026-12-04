import type { ReactNode } from "react";

import { TILE_SPECS, type TileId } from "./tile-specs";

/** Icon, label and an optional control on the right: the top row of every tile. */
export function TileHeader({ id, label, action }: { id: TileId; label?: string; action?: ReactNode }) {
  const spec = TILE_SPECS[id];
  const Icon = spec.icon;
  return (
    <div className="flex items-center gap-2">
      <Icon className="size-3.5 text-dim" strokeWidth={1.75} aria-hidden />
      <h2 className="text-xs font-medium text-muted-foreground">{label ?? spec.label}</h2>
      {action && <div className="ml-auto">{action}</div>}
    </div>
  );
}

/** Small mono pill: a data source ("CoinGecko · news") or a caveat ("our estimate"). */
export function Pill({ children, accent = false }: { children: ReactNode; accent?: boolean }) {
  return (
    <span
      className={
        accent
          ? "inline-flex min-h-5 items-center gap-1 rounded-xl border border-primary/35 bg-primary/10 px-2 py-px font-mono text-[11px] leading-tight text-primary"
          : "inline-flex min-h-5 items-center gap-1 rounded-xl border border-input px-2 py-px font-mono text-[11px] leading-tight text-muted-foreground"
      }
    >
      {children}
    </span>
  );
}
