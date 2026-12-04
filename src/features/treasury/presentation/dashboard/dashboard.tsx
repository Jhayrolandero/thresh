import "./dashboard.css";

import { getLatestAlerts } from "@/features/watch/application/server-alerts";

import type { DashboardRun } from "../../application/get-dashboard";
import { formatUtcTime } from "./format";
import { holdingsView } from "./holdings-view";
import { marketView } from "./market-view";
import { moneyFlowView } from "./money-flow-view";
import { newsView } from "./news-view";
import { NoticedSection } from "./noticed-section";
import { RulesStrip, RulesStripSkeleton } from "./rules-strip";
import { sellCostView } from "./sell-cost-view";
import { stableShareView } from "./stable-share-view";
import { TileSlot, TileSkeleton } from "./tile-slot";
import { TILE_GRID, TILE_IDS } from "./tile-specs";
import { totalValueView } from "./total-value-view";
import { valueHistoryView } from "./value-history-view";

/** HFDashboard's A2 Bento (minus the runway and big-holders tiles), the rules strip and the payments timeline. */
export function Dashboard({ run }: { run: DashboardRun }) {
  const { tiles, network } = run;
  return (
    <div className="flex flex-col gap-5 py-6">
      <div className={TILE_GRID}>
        <TileSlot id="total-value" network={network} result={tiles.totalValue} view={(d) => totalValueView(d, network)} />
        <TileSlot id="value-history" network={network} result={tiles.valueHistory} view={(d) => valueHistoryView(d, network)} />
        <TileSlot id="stable-share" network={network} result={tiles.stableShare} view={(d) => stableShareView(d, network)} />
        <TileSlot id="money-flow" network={network} result={tiles.moneyFlow} view={moneyFlowView} />
        <TileSlot id="holdings" network={network} result={tiles.holdings} view={(d) => holdingsView(d, network)} />
        <TileSlot id="market" network={network} result={tiles.market} view={marketView} />
        <TileSlot id="sell-cost" network={network} result={tiles.sellCost} view={sellCostView} />
        <TileSlot id="news" network={network} result={tiles.news} view={newsView} />
      </div>
      <RulesStrip address={run.address} network={network} sources={run.sources} />
      <NoticedSection result={tiles.noticed} alerts={getLatestAlerts({ address: run.address, network })} address={run.address} network={network} />
      <p className="text-right font-mono text-xs text-dim">Prices as of {formatUtcTime(run.fetchedAt)}</p>
    </div>
  );
}

/** Shown while the page reads its address and network: the same grid of skeletons. */
export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-5 py-6" aria-busy="true">
      <div className={TILE_GRID}>
        {TILE_IDS.map((id) => (
          <TileSkeleton key={id} id={id} />
        ))}
      </div>
      <RulesStripSkeleton />
    </div>
  );
}
