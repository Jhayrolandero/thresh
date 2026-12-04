import type { MarketData } from "../../application/dashboard-tiles";
import { cn } from "@/lib/utils";
import { formatPct } from "./format";
import { CoinMark, Delta, Stat } from "./tile-parts";
import type { TileView } from "./tile-slot";

const W = 300;
const H = 56;
const PAD = 4;

/** The total market cap over 24h as a dithered area under a line; null when there is no series. */
function Sparkline({ series, up }: { series: number[]; up: boolean }) {
  const min = Math.min(...series);
  const span = Math.max(...series) - min;
  const points = series.map((v, i) => {
    const x = (i / (series.length - 1)) * W;
    const y = span === 0 ? H / 2 : H - PAD - ((v - min) / span) * (H - 2 * PAD);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const color = up ? "#2fd27a" : "#ff4f6d";
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Total crypto market cap, last 24 hours" className="block h-14 w-full">
      <defs>
        <pattern id="market-dots" width="3" height="3" patternUnits="userSpaceOnUse">
          <rect width="1" height="1" fill={color} opacity="0.45" />
        </pattern>
      </defs>
      <polygon points={`0,${H} ${points.join(" ")} ${W},${H}`} fill="url(#market-dots)" />
      <polyline points={points.join(" ")} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** How the whole crypto market moved in 24h (with its 24h line), the coins held and how they moved, and one coin trending on CoinGecko (a held one if there is one). */
export function marketView(data: MarketData): TileView {
  const change = data.marketCapChange24hPct;
  const up = change !== null && change >= 0;
  const t = data.trending;
  const series = data.marketCapSeries;
  return {
    body: (
      <>
        <div className="flex h-28 min-w-0 flex-col justify-end gap-2">
          {series && <Sparkline series={series} up={series[series.length - 1] >= series[0]} />}
          {data.heldCoins.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {data.heldCoins.map((c) => (
                <span key={c.tokenAddress} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-card py-0 pr-2.5 pl-[3px] text-xs">
                  <CoinMark label={c.label} imageUrl={c.imageUrl} size={22} />
                  <span className="font-semibold">{c.label}</span>
                  <Delta pct={c.change24hPct} className="font-mono text-[11.5px]" />
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-end justify-between gap-4">
          <Stat label="Market cap · 24h" className="gap-1.5">
            <span className={cn("text-[32px] leading-none font-semibold tracking-[-0.03em]", change === null ? "text-dim" : up ? "text-up" : "text-down")}>
              {change === null ? "—" : `${up ? "▲" : "▼"} ${formatPct(Math.abs(change))}`}
            </span>
          </Stat>
          {t && (
            <Stat label={`${t.symbol} trending`} align="end" className="gap-1.5">
              <span className="font-mono text-[15px] text-accent-text">#{t.rank}</span>
            </Stat>
          )}
        </div>
      </>
    ),
  };
}
