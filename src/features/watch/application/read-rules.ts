import type { SnapshotLoader } from "@/features/rules/application/treasury-rules";
import { checkTreasuryRules } from "@/features/rules/application/treasury-rules";
import type { RuleRepository } from "@/features/rules/data/rule-repository";
import { hasPriceLevel, parseCheck } from "@/features/rules/domain/check";
import type { Rule } from "@/features/rules/domain/rule";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { RuleReading } from "../domain/detect-rule-changes";

/** A price-level rule's arm, from its row: it fires once per arm (see RuleReading.oneShot). */
const oneShotOf = (rule: Rule): RuleReading["oneShot"] => {
  const parsed = parseCheck(rule.check);
  return parsed.ok && hasPriceLevel(parsed.check) ? { armedAt: rule.armedAt.toISOString() } : undefined;
};

/** Every enabled rule of the treasury, checked now on the snapshot, as the watch tick reads it. Rules that are off are not read. */
export async function readRules(
  treasury: WatchedTreasury,
  deps: { rules: Pick<RuleRepository, "listByTreasury">; snapshot: SnapshotLoader },
): Promise<RuleReading[]> {
  const stored = await deps.rules.listByTreasury(treasury.id);
  const byId = new Map(stored.map((r) => [r.id, r]));
  const checked = await checkTreasuryRules({ snapshot: deps.snapshot }, treasury, stored);
  return checked.rows.flatMap((r) => {
    if (!r.result) return [];
    const rule = byId.get(r.id);
    const oneShot = rule ? oneShotOf(rule) : undefined;
    return [{ id: r.id, text: r.text, status: r.result.status, now: r.result.now, detail: r.result.detail, ...(r.share ? { limitPct: r.share.limitPct } : {}), ...(oneShot ? { oneShot } : {}) }];
  });
}
