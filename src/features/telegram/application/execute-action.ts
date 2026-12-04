import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { addRule, deleteRule, RuleInputError, setRuleEnabled, type ManageDeps, type TreasuryTarget } from "@/features/rules/application/manage-rules";
import { LabelInputError, renameTreasury } from "@/features/treasury/application/rename-treasury";
import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { DraftTransactionError } from "@/features/vote-drafts/data/draft-errors";
import { MAINNET_VOTE_WARNING, draftLink, type DraftOutcome } from "@/features/vote-drafts/domain/vote-draft";

/** A change that could not be made: the message is safe to show in the group. */
export class ActionFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionFailedError";
  }
}

export type ExecuteDeps = {
  manage: ManageDeps;
  treasuries: Pick<TreasuryRepository, "setLabel">;
  /** The vote-drafts feature's own entry point: it re-checks that the rule is broken now. */
  draftVote: (target: TreasuryTarget, ruleId: string) => Promise<DraftOutcome>;
};

/** Makes one confirmed change on the group's treasury, the same way the web does. Returns the line to show; throws ActionFailedError with a reason that is safe to show. */
export async function executeAction(deps: ExecuteDeps, target: TreasuryTarget, action: ProposedAction): Promise<string> {
  try {
    return await run(deps, target, action);
  } catch (error) {
    if (error instanceof ActionFailedError) throw error;
    if (error instanceof RuleInputError || error instanceof LabelInputError) throw new ActionFailedError(error.message);
    if (error instanceof DraftTransactionError) throw new ActionFailedError(`drafting failed on ${target.network}: ${error.message}`);
    throw new ActionFailedError(action.kind === "draft_vote" ? "drafting failed (network or database). Check Squads before asking again." : "something went wrong (network or database). Nothing was changed.");
  }
}

async function run(deps: ExecuteDeps, target: TreasuryTarget, action: ProposedAction): Promise<string> {
  switch (action.kind) {
    case "add_rule":
      // addRule checks the check and its numbers again: the stored JSON is not trusted.
      await addRule(deps.manage, target, { text: action.text, check: action.check, addedBy: "you" });
      return `Added: "${action.text}"`;
    case "set_rule_enabled":
      await setRuleEnabled(deps.manage, target, action.ruleId, action.enabled);
      return `${action.enabled ? "Resumed" : "Paused"}: "${action.ruleText}"`;
    case "delete_rule":
      await deleteRule(deps.manage, target, action.ruleId);
      return `Deleted: "${action.ruleText}"`;
    case "rename":
      await renameTreasury({ treasuries: deps.treasuries }, target, action.label);
      return `Treasury renamed to "${action.label}"`;
    case "draft_vote":
      return voteLine(await deps.draftVote(target, action.ruleId), target);
  }
}

function voteLine(outcome: DraftOutcome, target: TreasuryTarget): string {
  if (outcome.status === "refused") throw new ActionFailedError(outcome.reason);
  const { draft } = outcome;
  const link = draftLink(draft.signature, draft.proposalPda, draft.network);
  const lead = outcome.status === "already_open" ? "A vote for this rule is already open" : "Vote drafted";
  return [`${lead} (proposal ${draft.transactionIndex}, ${draft.proposal?.approvals ?? "?"} of ${draft.threshold} votes): ${link}`, ...(target.network === "mainnet" ? [MAINNET_VOTE_WARNING] : [])].join("\n");
}
