import type { HoldingsData, ListedHolding } from "../../application/dashboard-tiles";
import { cn } from "@/lib/utils";
import { formatPct, formatUsd } from "./format";
import { CAPS, CoinMark, CornerArt, Delta, GLOW } from "./tile-parts";
import type { TileView } from "./tile-slot";

/** Coins shown as full rows; the rest of the listed ones are chips. */
const ROWS = 2;
const shareText = (pct: number) => formatPct(pct, { digits: pct < 1 ? 1 : 0 });

/**
 * What the treasury holds: a dithered share bar (the largest coin in the accent, the second in white, the rest
 * flat), the two largest coins as rows, the other listed coins as chips, and how many more there are.
 */
export function holdingsView(data: HoldingsData): TileView {
  const count = `${data.count} ${data.count === 1 ? "coin" : "coins"}`;
  const header = (
    <div className="relative flex flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-[17px] font-medium">Holdings</h2>
        <span className={CAPS}>{count}</span>
      </div>
      <p className="max-w-[70%] text-[13.5px] text-muted-foreground">Share of the treasury by coin.</p>
    </div>
  );
  if (data.top.length === 0) {
    return { empty: true, header, body: <p className="text-[13px] text-muted-foreground">No priced holdings yet.</p> };
  }
  const rows = data.top.slice(0, ROWS);
  const chips = data.top.slice(ROWS);
  const restShare = data.top.slice(ROWS).reduce((sum, h) => sum + h.sharePct, 0) + data.restSharePct;
  return {
    header,
    glow: GLOW.warm,
    art: <CornerArt kind="warm-diamond" size={120} className="-top-[18px] -right-[22px]" />,
    body: (
      <>
        <div className="h-5 shrink-0" />
        <div role="img" aria-label="Allocation by coin" className="flex h-11 shrink-0 gap-[3px]">
          {rows.map((h, i) => (
            <span key={h.tokenAddress} className={cn("dash-grow-x min-w-[5px]", i === 0 ? "t-dbar-acc" : "t-dbar-ink")} style={{ width: `${h.sharePct}%`, animationDelay: `${i * 120}ms` }} />
          ))}
          {restShare > 0 && <span className="min-w-[5px] bg-line-2" style={{ width: `${restShare}%` }} />}
        </div>
        <ul className="flex flex-col">
          {rows.map((h) => (
            <Row key={h.tokenAddress} holding={h} />
          ))}
        </ul>
        {(chips.length > 0 || data.moreCount > 0) && (
          <ul className="flex flex-wrap gap-2">
            {chips.map((h) => (
              <li key={h.tokenAddress} className="flex h-[34px] items-center gap-2 rounded-full border border-border bg-card py-0 pr-3 pl-1 text-[12.5px] transition-colors hover:border-line-2 hover:bg-raise">
                <CoinMark label={h.label} imageUrl={h.imageUrl} size={24} />
                <span className="font-semibold">{h.label}</span>
                <span className="font-mono text-muted-foreground">{shareText(h.sharePct)}</span>
                <span className="font-mono text-dim">{formatUsd(h.valueUsd)}</span>
                <Delta pct={h.change24hPct} className="font-mono text-xs" />
              </li>
            ))}
            {data.moreCount > 0 && <li className="flex h-[34px] items-center px-3 text-[12.5px] text-dim">{data.moreCount} more</li>}
          </ul>
        )}
      </>
    ),
  };
}

function Row({ holding: h }: { holding: ListedHolding }) {
  return (
    <li className="flex items-center gap-3 border-b border-border px-2 py-2.5 transition-colors hover:bg-raise">
      <CoinMark label={h.label} imageUrl={h.imageUrl} size={32} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-semibold">{h.label}</span>
        <span className="font-mono text-xs text-dim">{shareText(h.sharePct)} of value</span>
      </div>
      <div className="flex flex-col items-end font-mono text-[13px]">
        <span>{formatUsd(h.valueUsd)}</span>
        <Delta pct={h.change24hPct} className="text-xs" />
      </div>
    </li>
  );
}
