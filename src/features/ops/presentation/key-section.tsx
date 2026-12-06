import { DatabaseIcon } from "lucide-react";

import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import type { KeyInfo } from "@/features/treasury/domain/key-info";

import { loadKeyInfo } from "../application/admin-data";
import { countText } from "../domain/format";
import { SectionShell, StatTile, TileGrid, Unreadable } from "./parts";

const TITLE = "CoinGecko key";
const DESCRIPTION = "Plan and usage.";

export async function KeySection() {
  let key: KeyInfo;
  try {
    key = await loadKeyInfo();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <TileGrid min={220}>
        <StatTile label="Plan" value={key.plan} />
        <StatTile label="Calls this month" value={countText(key.callsThisMonth)} sub={`of ${countText(key.monthlyCredit)}`} />
        <StatTile label="Remaining" value={countText(key.remainingThisMonth)} sub="calls left this month" />
        <StatTile label="Rate limit" value={countText(key.ratePerMinute)} sub="per minute" />
      </TileGrid>
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <DatabaseIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
        {COINGECKO_ATTRIBUTION}
      </div>
    </SectionShell>
  );
}
