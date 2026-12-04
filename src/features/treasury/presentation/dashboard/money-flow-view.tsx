import type { MoneyFlowData } from "../../application/dashboard-tiles";
import { shortenAddress } from "../../domain/solana-address";
import { cn } from "@/lib/utils";
import { formatAmount, formatUsd } from "./format";
import { Stat } from "./tile-parts";
import type { TileView } from "./tile-slot";

const BAR_AREA = 48;
const MIN_BAR = 2;
const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Token transfers out and in over 30 days: a bar per day (out above in, dithered), the largest payment, and the two totals. SPL tokens only: CoinGecko does not return native SOL transfers. */
export function moneyFlowView(data: MoneyFlowData): TileView {
  const max = Math.max(1, ...data.daily.map((d) => d.outUsd + d.inUsd));
  const px = (usd: number) => (usd > 0 ? Math.max(MIN_BAR, (usd / max) * BAR_AREA) : 0);
  const notes = [
    data.unpricedCount > 0 ? `${data.unpricedCount} transfers of unpriced tokens are left out.` : null,
    data.truncated ? `Latest ${data.transferCount} transfers only.` : null,
  ].filter((n): n is string => n !== null);
  const largest = data.largest;
  return {
    empty: data.transferCount === 0,
    body: (
      <>
        <div className="flex min-w-0 flex-1 flex-col justify-end gap-2">
          {data.transferCount === 0 ? (
            <p className="text-[13px] text-muted-foreground">No transfers in the last 30 days.</p>
          ) : (
            <>
              <div
                role="img"
                aria-label={`Daily money out and in over 30 days: ${data.outCount} payments out, ${data.inCount} in`}
                className="flex items-end gap-0.5 border-b border-border"
                style={{ height: BAR_AREA }}
              >
                {data.daily.map((d, i) => (
                  <span key={i} className="flex h-full flex-1 flex-col justify-end" title={`${formatUsd(d.outUsd)} out · ${formatUsd(d.inUsd)} in`}>
                    {d.outUsd + d.inUsd === 0 ? (
                      <span className="h-0.5 bg-line-2" />
                    ) : (
                      <>
                        {d.inUsd > 0 && <span className="t-dbar-ink" style={{ height: px(d.inUsd) }} />}
                        {d.outUsd > 0 && <span className="t-dbar-acc" style={{ height: px(d.outUsd) }} />}
                      </>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex justify-between font-mono text-[10.5px] text-dim">
                <span>30d ago</span>
                <span className="inline-flex gap-2.5">
                  <Key className="t-dbar-acc" label="out" />
                  <Key className="t-dbar-ink" label="in" />
                </span>
                <span>today</span>
              </div>
              {largest && (
                <div className="flex min-w-0 items-center gap-2 border border-border px-2 py-1.5 font-mono text-[11.5px]">
                  <span className="tracking-[0.08em] text-dim">LARGEST</span>
                  <span className="truncate text-foreground">
                    {formatAmount(largest.amount)} {largest.symbol} → {shortenAddress(largest.toAddress)} · {dayFormat.format(new Date(largest.at))}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex items-end justify-between gap-4">
          <Stat label={`Out · ${data.outCount}`} className="gap-1.5" data-flow="out">
            <span className="text-[32px] leading-none font-semibold tracking-[-0.03em]">{formatUsd(data.outUsd)}</span>
          </Stat>
          <Stat label={`In · ${data.inCount}`} align="end" className="gap-1.5" data-flow="in">
            <span className="font-mono text-[15px] text-muted-foreground">{formatUsd(data.inUsd)}</span>
          </Stat>
        </div>
        {notes.length > 0 && <p className="line-clamp-2 text-[11px] leading-snug text-dim">{notes.join(" ")}</p>}
      </>
    ),
  };
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-[5px]">
      <span className={cn("size-2", className)} />
      {label}
    </span>
  );
}
