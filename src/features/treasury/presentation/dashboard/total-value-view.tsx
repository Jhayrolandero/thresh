import type { TotalValueData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { formatUsd } from "./format";
import { Delta, Stat } from "./tile-parts";
import { TileHeader } from "./tile-header";
import { SourceLine, type TileView } from "./tile-slot";

/** The hero tile: a moving dithered strip on top (the canvas's art strip over the app's own dither), the number at the bottom. */
export function totalValueView(data: TotalValueData, network: SolanaNetwork): TileView {
  return {
    bare: true,
    glow: "rgba(255,90,38,0.16)",
    body: (
      <>
        <div className="relative h-16 shrink-0 overflow-hidden border-b border-border" aria-hidden>
          {/* .dz sets its own position, so the app's dither sits in a wrapper that is placed. */}
          <div className="absolute inset-0 opacity-25">
            <div className="dz dz-chunk dz-accent size-full" />
          </div>
          <div className="t-dither absolute inset-0" />
        </div>
        <div className="relative flex flex-1 flex-col gap-3 p-5">
          <TileHeader id="total-value" description={network === "mainnet" ? undefined : "Devnet balances, valued at mainnet prices."} />
          <div className="min-h-2 flex-1" />
          <span className="text-[40px] leading-none font-semibold tracking-[-0.035em]" data-testid="total-usd">
            {formatUsd(data.totalUsd)}
          </span>
          <div className="flex gap-7">
            <Stat label="24h">
              {data.change24hPct !== null ? <Delta pct={data.change24hPct} className="font-mono text-[15px]" /> : <span className="font-mono text-[15px] text-dim">not available</span>}
            </Stat>
            <Stat label="Coins">
              <span className="font-mono text-[15px]">{data.holdingCount}</span>
            </Stat>
          </div>
          <SourceLine id="total-value" network={network} />
        </div>
      </>
    ),
  };
}
