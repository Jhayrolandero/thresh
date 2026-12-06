import { loadHeliusUsage } from "../application/admin-data";
import { countText } from "../domain/format";
import type { HeliusUsage } from "../domain/helius-usage";
import { SectionShell, StatTile, TileGrid, Unreadable } from "./parts";

const TITLE = "Helius";
const DESCRIPTION = "Credits for the current cycle.";

export async function HeliusSection() {
  let usage: HeliusUsage | null;
  try {
    usage = await loadHeliusUsage();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  if (!usage) {
    return (
      <SectionShell title={TITLE} description={DESCRIPTION}>
        <p className="text-[13.5px] text-muted-foreground">Set HELIUS_PROJECT_ID to see Helius usage.</p>
      </SectionShell>
    );
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <TileGrid min={220}>
        <StatTile label="Plan" value={usage.plan} />
        <StatTile label="Credits remaining" value={countText(usage.creditsRemaining)} sub={`of ${countText(usage.creditsLimit)}`} />
        <StatTile label="Credits used" value={countText(usage.creditsUsed)} />
        <StatTile label="Enhanced API credits" value={countText(usage.enhancedApiCredits)} sub="what History draws on" />
        <StatTile label="Cycle" value={usage.cycle ? usage.cycle.start : "Not given"} sub={usage.cycle ? `until ${usage.cycle.end}` : undefined} />
        {usage.prepaidRemaining !== null && <StatTile label="Prepaid remaining" value={countText(usage.prepaidRemaining)} />}
      </TileGrid>
    </SectionShell>
  );
}
