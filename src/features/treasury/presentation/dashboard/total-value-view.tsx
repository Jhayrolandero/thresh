import { TrendingDownIcon, TrendingUpIcon, WalletIcon } from "lucide-react";

import type { TotalValueData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { formatPct, formatUsd } from "./format";
import { valuationNote } from "./network-note";
import { SourceLine, type TileView } from "./tile-slot";

/** HFDashboard's hero tile: dithered band on top, the number at the bottom. */
export function totalValueView(data: TotalValueData, network: SolanaNetwork): TileView {
  const change = data.change24hPct;
  const Trend = change !== null && change < 0 ? TrendingDownIcon : TrendingUpIcon;
  return {
    bare: true,
    frameClass: "relative overflow-hidden border-input",
    body: (
      <>
        {/* .dz sets its own position, so the dither sits in a wrapper that is placed. */}
        <div className="absolute inset-x-0 top-0 bottom-[55%]" aria-hidden>
          <div className="dz dz-chunk dz-accent size-full" />
        </div>
        <div
          className="absolute inset-x-0 top-[45%] bottom-0 bg-[linear-gradient(180deg,rgba(18,21,19,0),#121513_30%)]"
          aria-hidden
        />
        <div className="relative z-[2] mt-auto flex flex-col gap-2.5 p-5">
          <div className="flex items-center gap-2">
            <WalletIcon className="size-3.5 text-dim" strokeWidth={1.75} aria-hidden />
            <h2 className="text-xs font-medium text-muted-foreground">Total value</h2>
          </div>
          <span className="font-mono text-[clamp(40px,5vw,64px)] leading-none tracking-[-0.03em]" data-testid="total-usd">
            {formatUsd(data.totalUsd)}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {change !== null ? (
              <span
                className={`inline-flex h-5 items-center gap-1 rounded-full border px-2 text-[11.5px] font-medium ${
                  change < 0 ? "border-input bg-secondary text-muted-foreground" : "border-primary/35 bg-primary/10 text-primary"
                }`}
              >
                <Trend className="size-3" aria-hidden />
                {formatPct(change, { sign: true })} in 24h
              </span>
            ) : (
              <span className="font-mono text-[12.5px] text-muted-foreground">24h change not available</span>
            )}
            <span className="font-mono text-[12.5px] text-muted-foreground">
              {data.holdingCount} {data.holdingCount === 1 ? "coin" : "coins"}
            </span>
          </div>
          <SourceLine id="total-value" network={network}>
            {valuationNote(network)}
          </SourceLine>
        </div>
      </>
    ),
  };
}
