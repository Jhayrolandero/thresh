import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { WatchableKind, WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { RuleRepository } from "../data/rule-repository";
import { parseCheck } from "../domain/check";
import { ungroundedNumbers } from "../domain/grounding";
import { sameCheck, type Rule, type RuleAuthor, type RuleDraft } from "../domain/rule";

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

export type TreasuryTarget = { address: string; network: SolanaNetwork };
export type RuleInput = { text: string; check: unknown; addedBy: RuleAuthor };

/** The label a treasury gets when it is first watched. */
export const defaultLabel = (address: string) => `Treasury ${shortenAddress(address)}`;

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
 * A first watch gets the default label; a stored label is kept. The Neon HTTP
 * driver has no transactions, so this is an upsert then one multi-row insert.
 */
export async function startWatching(
  deps: ManageDeps,
  input: TreasuryTarget & { kind: WatchableKind; multisigAddress: string | null; rules: RuleInput[] },
): Promise<{ treasury: WatchedTreasury; added: Rule[] }> {
  const drafts = input.rules.map(toDraft);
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
export async function addRule(deps: ManageDeps, target: TreasuryTarget, input: RuleInput): Promise<Rule> {
  const treasury = await watchedOrThrow(deps, target);
  const draft = toDraft(input);
  const [added] = newOnly([draft], await deps.rules.listByTreasury(treasury.id));
  if (!added) throw new RuleInputError("This treasury already has that rule.");
  const [row] = await deps.rules.add(treasury.id, [added]);
  return row;
}

export async function setRuleEnabled(deps: ManageDeps, target: TreasuryTarget, id: string, enabled: boolean): Promise<Rule> {
  const treasury = await watchedOrThrow(deps, target);
  const row = await deps.rules.setEnabled(treasury.id, id, enabled);
  if (!row) throw new RuleInputError("That rule no longer exists.");
  return row;
}

export async function deleteRule(deps: ManageDeps, target: TreasuryTarget, id: string): Promise<void> {
  const treasury = await watchedOrThrow(deps, target);
  if (!(await deps.rules.remove(treasury.id, id))) throw new RuleInputError("That rule no longer exists.");
}
