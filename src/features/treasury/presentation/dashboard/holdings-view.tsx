import type { HoldingsData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { cn } from "@/lib/utils";
import { formatPct, formatUsd } from "./format";
import { valuationNote } from "./network-note";
import type { TileView } from "./tile-slot";

/** Bar segments and legend swatches, one per listed coin, in order: the three dithered ones from HFDashboard, then flat greys. */
const SEGMENTS = [
  { swatch: "#FF7A1A", bar: "dz dz-heavy dz-accent" },
  { swatch: "#F2F0E6", bar: "dz dz-mid dz-plain" },
  { swatch: "#6B6F63", bar: "dz dz-light dz-plain" },
  { swatch: "#A9A79C", bar: "bg-[#A9A79C]" },
  { swatch: "#34382F", bar: "bg-[#34382F]" },
  { swatch: "#C9C7BC", bar: "bg-[#C9C7BC]" },
  { swatch: "#52564B", bar: "bg-[#52564B]" },
  { swatch: "#8A8D81", bar: "bg-[#8A8D81]" },
];
const REST_BAR = "bg-[#232723]";

/** What the treasury holds: a share bar, then the eight largest coins and how many more there are. */
export function holdingsView(data: HoldingsData, network: SolanaNetwork): TileView {
  if (data.top.length === 0) {
    return {
      empty: true,
      action: <span className="text-xs text-dim">{data.count} coins</span>,
      body: <p className="text-[13px] text-muted-foreground">No priced holdings yet.</p>,
    };
  }
  return {
    badges: valuationNote(network),
    action: (
      <span className="text-xs text-dim">
        {data.count} {data.count === 1 ? "coin" : "coins"}
      </span>
    ),
    body: (
      <>
        <div className="flex h-[50px] shrink-0 gap-[3px] overflow-hidden rounded-md" aria-hidden>
          {data.top.map((h, i) => (
            <div
              key={h.tokenAddress}
              className={cn("dash-grow-x h-full min-w-[3px]", SEGMENTS[i].bar)}
              style={{ width: `${h.sharePct}%`, animationDelay: `${i * 120}ms` }}
            />
          ))}
          {data.restSharePct > 0 && <div className={cn("dash-grow-x h-full min-w-[3px]", REST_BAR)} style={{ width: `${data.restSharePct}%` }} />}
        </div>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {data.top.map((h, i) => (
            <li key={h.tokenAddress} className="flex min-w-0 items-center gap-2">
              <CoinMark imageUrl={h.imageUrl} color={SEGMENTS[i].swatch} />
              <div className="flex min-w-0 flex-col gap-px">
                <span className="truncate text-[13px] font-semibold">
                  {h.label} <span className="font-mono font-normal text-muted-foreground">{formatPct(h.sharePct, { digits: h.sharePct < 1 ? 1 : 0 })}</span>
                </span>
                <span className="truncate font-mono text-[11.5px] text-dim">
                  {formatUsd(h.valueUsd)}
                  {h.change24hPct !== null && (
                    <>
                      {" · "}
                      <span className={h.change24hPct > 0 ? "text-primary" : undefined}>{formatPct(h.change24hPct, { sign: true })}</span>
                    </>
                  )}
                </span>
              </div>
            </li>
          ))}
          {data.moreCount > 0 && (
            <li className="flex items-center text-[13px] text-dim">{data.moreCount} more</li>
          )}
        </ul>
      </>
    ),
  };
}

/**
 * The coin's CoinGecko image in a round 20px mark, ringed in its bar segment's
 * colour so the bar and the legend still match. Without an image (or until it
 * loads) the mark is a flat disc of that colour.
 */
function CoinMark({ imageUrl, color }: { imageUrl: string | null; color: string }) {
  if (!imageUrl) return <span className="size-2 shrink-0 rounded-[2px]" style={{ background: color }} aria-hidden />;
  return (
    <span className="mx-0.5 size-5 shrink-0 overflow-hidden rounded-full" style={{ background: color, boxShadow: `0 0 0 2px ${color}` }} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element -- CoinGecko CDN image; no next/image config */}
      <img src={imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
    </span>
  );
}
