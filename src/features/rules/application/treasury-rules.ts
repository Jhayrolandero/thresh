import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { RuleRepository } from "../data/rule-repository";
import { needsHistory, parseCheck } from "../domain/check";
import { checkFamilies, describeCheck } from "../domain/describe";
import { STATUS_RANK, evaluateCheck, type RuleCheck, type RuleStatus } from "../domain/evaluate";
import { shareLimitOf, type ShareLimit } from "../domain/share-limit";
import type { Rule, RuleAuthor } from "../domain/rule";
import type { Family } from "../domain/signals";
import type { RuleSnapshot } from "../domain/snapshot";

/** One rule as the Rules tab and the strip show it. */
export type RuleRow = {
  id: string;
  text: string;
  enabled: boolean;
  addedBy: RuleAuthor;
  families: Family[];
  /** "I'll check that …"; null when the stored check cannot be read. */
  preview: string | null;
  /** null while the rule is off: it is not checked. */
  result: RuleCheck | null;
  /** The limit of a share rule ("keep SOL at or below 65%"); null for any other rule. */
  share: ShareLimit | null;
};

export type TreasuryRules = {
  treasury: WatchedTreasury;
  rows: RuleRow[];
  /** When the data the rules were checked on was read; null when no rule was checked. */
  checkedAt: number | null;
};

export type RuleCounts = Record<RuleStatus, number> & { off: number; all: number };

export type SnapshotLoader = (treasury: WatchedTreasury, options: { needsHistory: boolean }) => Promise<RuleSnapshot>;

export type TreasuryRulesDeps = {
  treasuries: Pick<TreasuryRepository, "get">;
  rules: Pick<RuleRepository, "listByTreasury">;
  snapshot: SnapshotLoader;
};

const UNREADABLE = "This rule's stored check can't be read, so it is not checked.";

/** Pure: each rule checked against the snapshot (off rules are not), most urgent first. */
export function evaluateRules(rules: Rule[], snapshot: RuleSnapshot | null): RuleRow[] {
  const rows = rules.map((rule): RuleRow => {
    const parsed = parseCheck(rule.check);
    const base = { id: rule.id, text: rule.text, enabled: rule.enabled, addedBy: rule.addedBy };
    if (!parsed.ok) {
      return { ...base, families: [], preview: null, share: null, result: rule.enabled ? { status: "unknown", now: "unknown", detail: UNREADABLE, ratio: null } : null };
    }
    const result = rule.enabled && snapshot ? evaluateCheck(parsed.check, snapshot) : null;
    return { ...base, families: checkFamilies(parsed.check), preview: describeCheck(parsed.check), share: shareLimitOf(parsed.check), result };
  });
  return sortByUrgency(rows);
}

/** Broken, close, unknown, ok, then rules that are off; ties keep their order. */
export function sortByUrgency(rows: RuleRow[]): RuleRow[] {
  const rank = (r: RuleRow) => (r.result ? STATUS_RANK[r.result.status] : 9);
  return rows.map((row, i) => ({ row, i })).sort((a, b) => rank(a.row) - rank(b.row) || a.i - b.i).map(({ row }) => row);
}

export function countRules(rows: RuleRow[]): RuleCounts {
  const counts: RuleCounts = { broken: 0, close: 0, unknown: 0, ok: 0, off: 0, all: rows.length };
  for (const row of rows) {
    if (row.result) counts[row.result.status] += 1;
    else counts.off += 1;
  }
  return counts;
}

function wantsHistory(rules: Rule[]): boolean {
  return rules.some((r) => {
    if (!r.enabled) return false;
    const parsed = parseCheck(r.check);
    return parsed.ok && needsHistory(parsed.check);
  });
}

/**
 * A watched treasury's rules, each checked now (on page load). Null when the
 * treasury is not watched. The data is read only when a rule is on.
 */
export async function getTreasuryRules(
  deps: TreasuryRulesDeps,
  target: { address: string; network: SolanaNetwork },
): Promise<TreasuryRules | null> {
  const treasury = await deps.treasuries.get(target.address, target.network);
  if (!treasury) return null;
  return checkTreasuryRules(deps, treasury, await deps.rules.listByTreasury(treasury.id));
}

/** The rules of a treasury already looked up, checked now. */
export async function checkTreasuryRules(
  deps: Pick<TreasuryRulesDeps, "snapshot">,
  treasury: WatchedTreasury,
  rules: Rule[],
): Promise<TreasuryRules> {
  const anyOn = rules.some((r) => r.enabled);
  const snapshot = anyOn ? await deps.snapshot(treasury, { needsHistory: wantsHistory(rules) }) : null;
  return { treasury, rows: evaluateRules(rules, snapshot), checkedAt: snapshot?.fetchedAt ?? null };
}
