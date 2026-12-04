import type { MoneyFlowData } from "../../application/dashboard-tiles";
import { formatUsd } from "./format";
import type { TileView } from "./tile-slot";

const BAR_AREA = 44;

/** Token transfers out and in over 30 days, in dollars at today's prices. SPL tokens only: CoinGecko does not return native SOL transfers. */
export function moneyFlowView(data: MoneyFlowData): TileView {
  const max = Math.max(data.outUsd, data.inUsd);
  const height = (usd: number) => (max > 0 ? Math.max(3, (usd / max) * BAR_AREA) : 3);
  const notes = [
    "SPL tokens only; native SOL transfers not included (CoinGecko doesn't return them).",
    data.unpricedCount > 0 ? `${data.unpricedCount} transfers of unpriced tokens are left out.` : null,
    data.truncated ? `Latest ${data.transferCount} transfers only.` : null,
  ].filter((n): n is string => n !== null);

  return {
    empty: data.transferCount === 0,
    body: (
      <>
        <div className="flex items-end gap-3" style={{ height: BAR_AREA + 20 }}>
          {[
            { label: "Out", usd: data.outUsd, count: data.outCount, color: "#FF7A1A" },
            { label: "In", usd: data.inUsd, count: data.inCount, color: "#34382F" },
          ].map((bar) => (
            <div key={bar.label} className="flex flex-1 flex-col justify-end gap-1" data-flow={bar.label.toLowerCase()}>
              <span className="font-mono text-[13px]">{formatUsd(bar.usd)}</span>
              <div className="dash-grow-y rounded-t-[3px]" style={{ height: height(bar.usd), background: bar.color }} aria-hidden />
            </div>
          ))}
        </div>
        <div className="flex gap-3 text-[11.5px] text-dim">
          <span className="flex-1">Out · {data.outCount}</span>
          <span className="flex-1">In · {data.inCount}</span>
        </div>
        <p className="line-clamp-3 text-[11px] leading-snug text-dim" title={notes.join(" ")}>
          {notes.join(" ")}
        </p>
      </>
    ),
  };
}
