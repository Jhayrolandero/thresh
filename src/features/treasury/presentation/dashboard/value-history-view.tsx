import type { ValueHistoryData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import { RANGES, type Range } from "../../domain/value-history";
import { chartPaths } from "./chart-path";
import { formatPct, formatUsd } from "./format";
import { valuationNote } from "./network-note";
import { Pill } from "./tile-header";
import type { TileView } from "./tile-slot";
import { ValueHistoryChart, type RangeView } from "./value-history-chart";

const RANGE_LABEL: Record<Range, string> = { "7D": "7 days", "30D": "30 days", "90D": "90 days" };

/** Today's holdings at past prices, with a 7D / 30D / 90D switch (one 90-day price history per coin covers all three). */
export function valueHistoryView(data: ValueHistoryData, network: SolanaNetwork): TileView {
  const ranges: RangeView[] = RANGES.flatMap((range) => {
    const series = data.series[range];
    if (!series) return [];
    const first = series.points[0].v;
    const last = series.points[series.points.length - 1].v;
    const { coins, of, sharePct } = series.coverage;
    return [
      {
        key: range,
        label: `Value, last ${RANGE_LABEL[range]}`,
        ...chartPaths(series.points),
        change: series.changePct === null ? "—" : formatPct(series.changePct, { sign: true }),
        trend: series.changePct !== null && series.changePct < 0 ? ("down" as const) : ("up" as const),
        span: `${formatUsd(first)} → ${formatUsd(last)}`,
        coverage: `Covers ${coins} of ${of} ${of === 1 ? "coin" : "coins"}, ${formatPct(sharePct, { digits: 0 })} of today's value`,
      },
    ];
  });

  return {
    bare: true,
    body: (
      <ValueHistoryChart
        ranges={ranges}
        footer={
          <>
            <Pill>CoinGecko · price history</Pill>
            <Pill>our estimate: today&apos;s holdings at past prices</Pill>
            {valuationNote(network)}
          </>
        }
      />
    ),
  };
}
