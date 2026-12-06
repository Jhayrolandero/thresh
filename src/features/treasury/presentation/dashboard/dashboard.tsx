import "./dashboard.css";

import { Suspense } from "react";

import { watchedLabels } from "@/features/rules/application/server-rules";
import { PublishPricesAsOf } from "@/features/shell/presentation/shell-state";
import { getLatestAlerts } from "@/features/watch/application/server-alerts";

import type { DashboardRun } from "../../application/get-dashboard";
import type { SolanaNetwork } from "../../domain/solana-account";
import { holdingsView } from "./holdings-view";
import { marketView } from "./market-view";
import { moneyFlowView } from "./money-flow-view";
import { NewsAside } from "./news-view";
import { NoticedSection } from "./noticed-section";
import { RulesStrip } from "./rules-strip";
import { sellCostView } from "./sell-cost-view";
import { stableShareView } from "./stable-share-view";
import { TileSlot, TileSkeleton } from "./tile-slot";
import { GRID_TILE_IDS, TILE_GRID } from "./tile-specs";
import { totalValueView } from "./total-value-view";
import { valueHistoryView } from "./value-history-view";

/**
 * The overview: a title, the tile grid, the rules strip, and "What Thresh noticed" beside the latest news.
 * A visitor who is not a member of the treasury's Squad gets the tiles and the latest news, full width:
 * the rules and alerts are not read for them.
 */
export function Dashboard({ run, member }: { run: DashboardRun; member: boolean }) {
  const { tiles, network } = run;
  return (
    <div className="flex flex-col gap-5">
      <PublishPricesAsOf at={run.fetchedAt} />
      <Suspense fallback={<OverviewTitle name={null} />}>
        <NamedOverviewTitle address={run.address} network={network} />
      </Suspense>
      <div className={TILE_GRID}>
        <TileSlot id="total-value" network={network} result={tiles.totalValue} view={(d) => totalValueView(d, network)} />
        <TileSlot id="value-history" network={network} result={tiles.valueHistory} view={(d) => valueHistoryView(d, network)} />
        <TileSlot id="stable-share" network={network} result={tiles.stableShare} view={(d) => stableShareView(d, network)} />
        <TileSlot id="money-flow" network={network} result={tiles.moneyFlow} view={moneyFlowView} />
        <TileSlot id="holdings" network={network} result={tiles.holdings} view={holdingsView} />
        <TileSlot id="market" network={network} result={tiles.market} view={marketView} />
        <TileSlot id="sell-cost" network={network} result={tiles.sellCost} view={(d) => sellCostView(d, network)} />
      </div>
      {member && <RulesStrip address={run.address} network={network} sources={run.sources} />}
      <div className="flex flex-wrap items-start gap-4 pt-2">
        {member && <NoticedSection result={tiles.noticed} alerts={getLatestAlerts({ address: run.address, network })} address={run.address} network={network} />}
        <NewsAside result={tiles.news} network={network} />
      </div>
    </div>
  );
}

async function NamedOverviewTitle({ address, network }: { address: string; network: SolanaNetwork }) {
  const labels = await watchedLabels(address).catch(() => ({}) as Partial<Record<SolanaNetwork, string>>);
  return <OverviewTitle name={labels[network] ?? null} />;
}

/** The page's own heading: what the tiles below show. */
function OverviewTitle({ name }: { name: string | null }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-lg font-semibold tracking-[-0.01em]">Overview</h2>
      <p className="text-[13.5px] text-muted-foreground">What {name ?? "this treasury"} holds today, how it moved and what Thresh is checking.</p>
    </div>
  );
}

/** Shown while the page reads its address and network: the same grid of skeletons. */
export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      <OverviewTitle name={null} />
      <div className={TILE_GRID}>
        {GRID_TILE_IDS.map((id) => (
          <TileSkeleton key={id} id={id} />
        ))}
      </div>
    </div>
  );
}
