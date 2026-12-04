import type { MarketData } from "../../application/dashboard-tiles";
import { formatPct } from "./format";
import type { TileView } from "./tile-slot";

/** How the whole crypto market moved in 24h, and one coin trending on CoinGecko (a held one if there is one). */
export function marketView(data: MarketData): TileView {
  const change = data.marketCapChange24hPct;
  const up = change !== null && change >= 0;
  const t = data.trending;
  return {
    body: (
      <>
        <span className={`font-mono text-[30px] leading-none ${up ? "text-primary" : ""}`}>
          {change === null ? (
            "—"
          ) : (
            <>
              <span className="mr-1.5 text-[18px] align-middle">{up ? "▲" : "▼"}</span>
              {formatPct(Math.abs(change))}
            </>
          )}
        </span>
        <span className="text-[12.5px] leading-snug text-muted-foreground">
          {change === null ? "Market change not available." : `Crypto market ${up ? "up" : "down"} over 24h.`}
          {t && (
            <>
              {" "}
              <span className="text-primary">
                {t.symbol}
                {t.held ? " (you hold it)" : ""} is trending #{t.rank}
              </span>{" "}
              on CoinGecko.
            </>
          )}
        </span>
      </>
    ),
  };
}
