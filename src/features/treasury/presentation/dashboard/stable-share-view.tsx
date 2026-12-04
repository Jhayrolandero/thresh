import type { StableShareData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { formatPct, formatUsd } from "./format";
import { CornerArt, GLOW, Stat } from "./tile-parts";
import type { TileView } from "./tile-slot";

/** Stablecoins (USDC, USDT, PYUSD) against everything else, by value: a split bar and the two figures. */
export function stableShareView(data: StableShareData, network: SolanaNetwork): TileView {
  void network;
  const pct = Math.min(100, Math.max(0, data.sharePct));
  const names = data.symbols.length > 0 ? [...new Set(data.symbols)].join(", ") : null;
  const rest = Math.max(0, data.totalUsd - data.valueUsd);
  return {
    glow: GLOW.teal,
    art: <CornerArt kind="teal-orb" size={110} className="-top-5 -right-6" />,
    body: (
      <>
        <div className="flex h-28 min-w-0 flex-col justify-end gap-2">
          <div
            role="img"
            aria-label={`Stablecoins ${formatPct(data.sharePct, { digits: 0 })}, everything else ${formatPct(100 - data.sharePct, { digits: 0 })}`}
            className="flex h-9 gap-[3px]"
          >
            <span className="min-w-[3px] bg-[#3fa79b]" style={{ width: `${pct}%` }} />
            {pct < 100 && <span className="t-dbar-ink min-w-[3px] flex-1" />}
          </div>
          <Legend swatch="border border-[#3fa79b]" label={names ? `Stablecoins · ${names}` : "Stablecoins · none held"} value={`${formatPct(data.sharePct, { digits: 0 })} · ${formatUsd(data.valueUsd)}`} />
          <Legend swatch="bg-foreground" label="Everything else" value={`${formatPct(100 - data.sharePct, { digits: 0 })} · ${formatUsd(rest)}`} />
        </div>
        <div className="flex items-end justify-between gap-4">
          <Stat label="Stablecoins" className="gap-1.5">
            <span className="text-[32px] leading-none font-semibold tracking-[-0.03em]">{formatPct(data.sharePct, { digits: 0 })}</span>
          </Stat>
          <Stat label="Value" align="end" className="gap-1.5">
            <span className="font-mono text-[15px]">{formatUsd(data.valueUsd)}</span>
          </Stat>
        </div>
      </>
    ),
  };
}

function Legend({ swatch, label, value }: { swatch: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 text-[12.5px]">
      <span className={`size-2 shrink-0 ${swatch}`} />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
      <span className="font-mono text-xs text-foreground">{value}</span>
    </div>
  );
}
