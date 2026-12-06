import { DitherArt } from "@/common/dither/dither-art";

import type { TotalValueData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { formatUsd } from "./format";
import { Delta, Stat } from "./tile-parts";
import { TileHeader } from "./tile-header";
import { SourceLine, type TileView } from "./tile-slot";

/** The hero tile: a moving dithered strip on top, the number at the bottom. */
export function totalValueView(data: TotalValueData, network: SolanaNetwork): TileView {
  return {
    bare: true,
    glow: "rgba(255,90,38,0.16)",
    body: (
      <>
        <div className="relative h-16 shrink-0 overflow-hidden border-b border-border" aria-hidden>
          <DitherArt variant="strip" tone="warm" className="absolute inset-0 size-full" />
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
