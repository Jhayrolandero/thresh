import type { StableShareData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { formatPct, formatUsd } from "./format";
import { valuationNote } from "./network-note";
import type { TileView } from "./tile-slot";

/** Share of the treasury held in dollar stablecoins (USDC, USDT, PYUSD). */
export function stableShareView(data: StableShareData, network: SolanaNetwork): TileView {
  const pct = Math.min(100, Math.max(0, data.sharePct));
  const names = data.symbols.length > 0 ? [...new Set(data.symbols)].join(", ") : "No stablecoins held";
  return {
    badges: valuationNote(network),
    body: (
      <div className="flex items-center gap-3.5">
        <div
          className="grid size-[72px] shrink-0 place-items-center rounded-full"
          style={{ background: `conic-gradient(#FF7A1A ${pct}%, #34382F 0)` }}
          role="img"
          aria-label={`${formatPct(data.sharePct, { digits: 0 })} of the treasury is in stablecoins`}
        >
          <div className="grid size-[60px] place-items-center rounded-full bg-card">
            <span className="font-mono text-[15px]">{formatPct(data.sharePct, { digits: 0 })}</span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-mono text-[15px]">{formatUsd(data.valueUsd)}</span>
          <span className="text-xs text-dim">{names}</span>
        </div>
      </div>
    ),
  };
}
