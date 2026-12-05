import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { recordInBackground, type RecordActivity } from "@/features/ops/application/record-activity";
import { MAX_DETAIL, type ActivityInput } from "@/features/ops/domain/activity";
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
  /** Notes each change in the activity log (ops feature); absent: nothing is recorded. */
  record?: RecordActivity;
};

type Done = { line: string; /** What to log; null when nothing new was made (a vote that was already open). */ event: Pick<ActivityInput, "action" | "detail"> | null };
const detailOf = (text: string): string => text.slice(0, MAX_DETAIL);

/**
 * Makes one confirmed change on the group's treasury, the same way the web does, and logs it as done by
 * the Telegram user who tapped Save. Returns the line to show; throws ActionFailedError with a reason that is safe to show.
 */
export async function executeAction(deps: ExecuteDeps, target: TreasuryTarget, action: ProposedAction, by?: number): Promise<string> {
  let done: Done;
  try {
    done = await run(deps, target, action);
  } catch (error) {
    if (error instanceof ActionFailedError) throw error;
    if (error instanceof RuleInputError || error instanceof LabelInputError) throw new ActionFailedError(error.message);
    if (error instanceof DraftTransactionError) throw new ActionFailedError(`drafting failed on ${target.network}: ${error.message}`);
    throw new ActionFailedError(action.kind === "draft_vote" ? "drafting failed (network or database). Check Squads before asking again." : "something went wrong (network or database). Nothing was changed.");
  }
  // After the change is made and outside the try: a log that fails or hangs never turns a saved change into a failure or a wait.
  if (done.event) recordInBackground(deps.record, { ...done.event, telegramUserId: by ?? null, treasury: target });
  return done.line;
}

async function run(deps: ExecuteDeps, target: TreasuryTarget, action: ProposedAction): Promise<Done> {
  switch (action.kind) {
    case "add_rule":
      // addRule checks the check and its numbers again: the stored JSON is not trusted.
      await addRule(deps.manage, target, { text: action.text, check: action.check, addedBy: "you" });
      return { line: `Added: "${action.text}"`, event: { action: "rule_add", detail: detailOf(action.text) } };
    case "set_rule_enabled":
      await setRuleEnabled(deps.manage, target, action.ruleId, action.enabled);
      return { line: `${action.enabled ? "Resumed" : "Paused"}: "${action.ruleText}"`, event: { action: action.enabled ? "rule_resume" : "rule_pause", detail: detailOf(action.ruleText) } };
    case "delete_rule":
      await deleteRule(deps.manage, target, action.ruleId);
      return { line: `Deleted: "${action.ruleText}"`, event: { action: "rule_delete", detail: detailOf(action.ruleText) } };
    case "rename":
      await renameTreasury({ treasuries: deps.treasuries }, target, action.label);
      return { line: `Treasury renamed to "${action.label}"`, event: { action: "rename", detail: detailOf(action.label) } };
    case "draft_vote": {
      const outcome = await deps.draftVote(target, action.ruleId);
      return { line: voteLine(outcome, target), event: outcome.status === "drafted" ? { action: "vote_draft", detail: detailOf(action.ruleText) } : null };
    }
  }
}

function voteLine(outcome: DraftOutcome, target: TreasuryTarget): string {
  if (outcome.status === "refused") throw new ActionFailedError(outcome.reason);
  const { draft } = outcome;
  const link = draftLink(draft.signature, draft.proposalPda, draft.network);
  const lead = outcome.status === "already_open" ? "A vote for this rule is already open" : "Vote drafted";
  return [`${lead} (proposal ${draft.transactionIndex}, ${draft.proposal?.approvals ?? "?"} of ${draft.threshold} votes): ${link}`, ...(target.network === "mainnet" ? [MAINNET_VOTE_WARNING] : [])].join("\n");
}
