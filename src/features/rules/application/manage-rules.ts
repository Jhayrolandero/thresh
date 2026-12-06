import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { defaultLabel } from "@/features/treasury/domain/treasury-label";
import type { WatchableKind, WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { RuleRepository } from "../data/rule-repository";
import { hasPriceLevel, needsHistory, parseCheck, type Check } from "../domain/check";
import { ungroundedNumbers } from "../domain/grounding";
import { priceLevelRefusal, reEnableRefusal } from "../domain/price-level";
import { sameCheck, type Rule, type RuleAuthor, type RuleDraft } from "../domain/rule";
import type { RuleSnapshot } from "../domain/snapshot";

/** A rule that cannot be saved as sent: its message is safe to show. */
export class RuleInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleInputError";
  }
}

export type ManageDeps = {
  treasuries: Pick<TreasuryRepository, "get" | "watch">;
  rules: Pick<RuleRepository, "listByTreasury" | "add" | "setEnabled" | "remove">;
};

/**
 * What a price-level rule is held to when it is saved or turned on: the treasury as the watch tick reads it now (the
 * dashboard's own sources). Only read for a check that holds a price level.
 */
export type GuardDeps = ManageDeps & { snapshot(target: TreasuryTarget, options: { needsHistory: boolean }): Promise<RuleSnapshot> };

/** The treasury as it reads now for a price-level check; null when it can't be read (the guard then refuses). */
const readNow = (deps: GuardDeps, target: TreasuryTarget, check: Check): Promise<RuleSnapshot | null> =>
  deps.snapshot(target, { needsHistory: needsHistory(check) }).catch(() => null);

/** A price-level rule that is already broken on the treasury now is not saved: it would fire at once (and the price must be readable). */
async function refuseBrokenLevels(deps: GuardDeps, target: TreasuryTarget, drafts: RuleDraft[]): Promise<void> {
  for (const draft of drafts) {
    if (!hasPriceLevel(draft.check)) continue;
    const refusal = priceLevelRefusal(draft.check, await readNow(deps, target, draft.check));
    if (refusal) throw new RuleInputError(refusal);
  }
}

export type TreasuryTarget = { address: string; network: SolanaNetwork };
export type RuleInput = { text: string; check: unknown; addedBy: RuleAuthor };

const MAX_TEXT = 200;

/**
 * A rule from the page, checked again on the server: the check must parse and
 * use only numbers its words contain (the page could send anything).
 */
export function toDraft(input: RuleInput): RuleDraft {
  const text = input.text.trim().slice(0, MAX_TEXT);
  if (!text) throw new RuleInputError("A rule needs words.");
  const parsed = parseCheck(input.check);
  if (!parsed.ok) throw new RuleInputError("That rule's check is not valid.");
  if (ungroundedNumbers(parsed.check, text).length > 0) throw new RuleInputError("That rule's check uses a number its words don't have.");
  return { text, check: parsed.check, addedBy: input.addedBy };
}

/** Drafts not already among the treasury's rules (same check), nor repeated in the batch. */
function newOnly(drafts: RuleDraft[], existing: Rule[]): RuleDraft[] {
  const seen: unknown[] = existing.map((r) => r.check);
  return drafts.filter((d) => {
    if (seen.some((check) => sameCheck(check, d.check))) return false;
    seen.push(d.check);
    return true;
  });
}

/**
 * "Start watching": save (or refresh) the treasury, then add the ticked rules.
 * A first watch gets the default label (a known public treasury's name, else "Treasury <short>"); a stored label is kept. The Neon HTTP
 * driver has no transactions, so this is an upsert then one multi-row insert.
 */
export async function startWatching(
  deps: GuardDeps,
  input: TreasuryTarget & { kind: WatchableKind; multisigAddress: string | null; rules: RuleInput[] },
): Promise<{ treasury: WatchedTreasury; added: Rule[] }> {
  const drafts = input.rules.map(toDraft);
  await refuseBrokenLevels(deps, input, drafts);
  const existing = await deps.treasuries.get(input.address, input.network);
  const treasury = await deps.treasuries.watch({
    address: input.address,
    network: input.network,
    kind: input.kind,
    multisigAddress: input.multisigAddress,
    label: existing?.label ?? defaultLabel(input.address),
  });
  const current = existing ? await deps.rules.listByTreasury(treasury.id) : [];
  const added = await deps.rules.add(treasury.id, newOnly(drafts, current));
  return { treasury, added };
}

async function watchedOrThrow(deps: Pick<ManageDeps, "treasuries">, target: TreasuryTarget): Promise<WatchedTreasury> {
  const treasury = await deps.treasuries.get(target.address, target.network);
  if (!treasury) throw new RuleInputError("This treasury is not watched yet.");
  return treasury;
}

/** "+ Add a rule" on the Rules tab: a compiled rule the member confirmed. */
export async function addRule(deps: GuardDeps, target: TreasuryTarget, input: RuleInput): Promise<Rule> {
  const treasury = await watchedOrThrow(deps, target);
  const draft = toDraft(input);
  await refuseBrokenLevels(deps, target, [draft]);
  const [added] = newOnly([draft], await deps.rules.listByTreasury(treasury.id));
  if (!added) throw new RuleInputError("This treasury already has that rule.");
  const [row] = await deps.rules.add(treasury.id, [added]);
  return row;
}

/**
 * Turns a rule on or off. A price-level rule is not turned on while it would be broken at once (a fired one fires
 * again on the next tick otherwise); the refusal says where the price is. Every path that turns a rule on comes through here.
 */
export async function setRuleEnabled(deps: GuardDeps, target: TreasuryTarget, id: string, enabled: boolean): Promise<Rule> {
  const treasury = await watchedOrThrow(deps, target);
  if (enabled) {
    const rule = (await deps.rules.listByTreasury(treasury.id)).find((r) => r.id === id);
    const parsed = rule ? parseCheck(rule.check) : null;
    if (parsed?.ok && hasPriceLevel(parsed.check)) {
      const refusal = reEnableRefusal(parsed.check, await readNow(deps, target, parsed.check));
      if (refusal) throw new RuleInputError(refusal);
    }
  }
  const row = await deps.rules.setEnabled(treasury.id, id, enabled);
  if (!row) throw new RuleInputError("That rule no longer exists.");
  return row;
}

export async function deleteRule(deps: ManageDeps, target: TreasuryTarget, id: string): Promise<void> {
  const treasury = await watchedOrThrow(deps, target);
  if (!(await deps.rules.remove(treasury.id, id))) throw new RuleInputError("That rule no longer exists.");
}
