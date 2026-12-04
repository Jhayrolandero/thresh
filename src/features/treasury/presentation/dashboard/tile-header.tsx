import { DatabaseIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { SolanaNetwork } from "../../domain/solana-account";
import { TILE_SPECS, type TileId } from "./tile-specs";

/** A tile's title (17px, medium) and the one line under it that says what it shows; an optional control sits at the right of the title. */
export function TileHeader({
  id,
  network = "mainnet",
  title,
  description,
  action,
  className,
}: {
  id: TileId;
  network?: SolanaNetwork;
  title?: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const spec = TILE_SPECS[id];
  return (
    <div className={cn("relative flex flex-col gap-3", className)}>
      <div className="flex items-baseline gap-3">
        <h2 className="text-[17px] font-medium">{title ?? spec.label}</h2>
        {action && <div className="ml-auto">{action}</div>}
      </div>
      {description !== null && <p className={cn("text-[13.5px] text-muted-foreground", !spec.wideDescription && "max-w-[78%]")}>{description ?? spec.description(network)}</p>}
    </div>
  );
}

/** Small mono tag: a data source ("CoinGecko · news", with the database mark) or a caveat ("our estimate"). */
export function Pill({ children, accent = false }: { children: ReactNode; accent?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-[5px] border px-[7px] font-mono text-[10.5px] whitespace-nowrap",
        accent ? "border-primary/45 bg-primary/10 text-accent-text" : "border-border text-dim",
      )}
    >
      <DatabaseIcon className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden />
      {children}
    </span>
  );
}
