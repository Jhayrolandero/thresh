import type { SellCostData } from "../../application/dashboard-tiles";
import { formatPct, formatUsd } from "./format";
import { Pill } from "./tile-header";
import type { TileView } from "./tile-slot";

/** Our estimate of the price impact of selling everything at once, from pool depth. */
export function sellCostView(data: SellCostData): TileView {
  const { counted, of } = data.coins;
  return {
    badges: <Pill>our estimate</Pill>,
    body: (
      <>
        <span className="font-mono text-[30px] leading-none">
          {data.costPct > 0 && data.costPct < 0.1 ? "<0.1%" : formatPct(data.costPct, { digits: data.costPct < 10 ? 1 : 0 })}
        </span>
        <span className="text-[12.5px] leading-snug text-muted-foreground">
          about {formatUsd(data.costUsd)}, from pool depth
          <span className="block text-xs text-dim">
            covers {counted} of {of} coins, {formatPct(data.coveredSharePct, { digits: 0 })} of the value
          </span>
        </span>
      </>
    ),
  };
}
