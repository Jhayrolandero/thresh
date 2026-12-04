import type { SellCostData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { formatPct, formatUsd } from "./format";
import { CAPS, CoinMark, Stat } from "./tile-parts";
import { Pill } from "./tile-header";
import type { TileView } from "./tile-slot";

/** Our estimate of the price impact of selling everything at once, from pool depth: the cost of the largest coins one by one, then what you would get back. */
export function sellCostView(data: SellCostData, network: SolanaNetwork = "mainnet"): TileView {
  const { counted, of } = data.coins;
  const maxCost = Math.max(...data.byCoin.map((c) => c.costPct), 0.0001);
  return {
    badges: <Pill>our estimate</Pill>,
    description: `${network === "mainnet" ? "From pool depth" : "From mainnet pool depth"}. Covers ${counted} of ${of} coins, ${formatPct(data.coveredSharePct, { digits: 0 })} of the value.`,
    body: (
      <>
        <div className="flex h-28 min-w-0 flex-col justify-end gap-2">
          {data.byCoin.length > 0 && (
            <>
              <span className={CAPS}>Sell cost by coin · top {data.byCoin.length} by value</span>
              {data.byCoin.map((c) => (
                <div key={c.tokenAddress} className="grid grid-cols-[22px_64px_minmax(0,1fr)_52px] items-center gap-2 text-[12.5px]">
                  <CoinMark label={c.label} size={22} />
                  <span className="truncate font-semibold">{c.label}</span>
                  <div className="flex h-2.5 bg-raise">
                    <span className="t-dbar-acc" style={{ width: `${Math.max(2, (c.costPct / maxCost) * 100)}%` }} />
                  </div>
                  <span className="text-right font-mono text-xs text-muted-foreground">{formatCost(c.costPct)}</span>
                </div>
              ))}
            </>
          )}
        </div>
        <div className="flex items-end justify-between gap-4">
          <Stat label="You’d get back" className="gap-1.5">
            <span className="text-[32px] leading-none font-semibold tracking-[-0.03em]">{formatPct(data.backPct, { digits: 0 })}</span>
          </Stat>
          <Stat label="About" align="end" className="gap-1.5">
            <span className="font-mono text-[15px]">{formatUsd(data.backUsd)}</span>
          </Stat>
        </div>
      </>
    ),
  };
}

const formatCost = (pct: number) => (pct > 0 && pct < 0.1 ? "<0.1%" : formatPct(pct, { digits: pct < 10 ? 1 : 0 }));
