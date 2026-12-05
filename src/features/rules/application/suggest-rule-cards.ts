import { needsHistory, type Check } from "../domain/check";
import type { RuleSnapshot } from "../domain/snapshot";
import type { StarterRule } from "../domain/starter-rules";
import type { CompileResult } from "./compile-rule";
import { buildOnboardRules, type OnboardRules } from "./onboarding-rules";

/**
 * The rule cards after a watchable result: read the holdings, have the starter
 * rules written for them, and check every card on a snapshot that has what its
 * rule needs. Sources are cached, so reading the snapshot again with the 7-day
 * history costs only the chart read.
 */
export async function suggestRuleCards({
  proposals,
  readSnapshot,
  writeStarters,
}: {
  proposals: readonly CompileResult[];
  readSnapshot: (options: { needsHistory: boolean }) => Promise<RuleSnapshot>;
  /** Writes the starter rules for the snapshot's holdings; the member's own checks are dropped from them. */
  writeStarters: (snapshot: RuleSnapshot, ownChecks: readonly Check[]) => Promise<StarterRule[]>;
}): Promise<OnboardRules> {
  const own = proposals.flatMap((p) => (p.status === "compiled" ? [p.check] : []));
  const ownNeedHistory = own.some(needsHistory);
  let snapshot = await readSnapshot({ needsHistory: ownNeedHistory });
  const starters = await writeStarters(snapshot, own);
  // Holdings were needed to write the rules; a chosen 7-day rule needs the history read too.
  if (!ownNeedHistory && starters.some((s) => needsHistory(s.check))) snapshot = await readSnapshot({ needsHistory: true });
  return buildOnboardRules(snapshot, proposals, starters);
}
