import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { recordInBackground, type RecordActivity } from "@/features/ops/application/record-activity";
import { MAX_DETAIL, type ActivityInput } from "@/features/ops/domain/activity";
import { addRule, deleteRule, RuleInputError, setRuleEnabled, type GuardDeps, type TreasuryTarget } from "@/features/rules/application/manage-rules";
import { formatPct } from "@/features/rules/domain/format";
import { LabelInputError, renameTreasury } from "@/features/treasury/application/rename-treasury";
import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { DraftTransactionError } from "@/features/vote-drafts/data/draft-errors";
import { formatSol } from "@/features/vote-drafts/domain/draft-size";
import { MAINNET_VOTE_WARNING, STALE_QUOTE_LINE, draftLink, isSuggestion, type DraftOutcome, type VoteDraft } from "@/features/vote-drafts/domain/vote-draft";
import { suggestionMessage } from "@/features/vote-drafts/domain/vote-suggestion";

import { suggestionButtons, voteButtons, type UrlButton, type VoteLinkConfig } from "../domain/vote-buttons";

/** A change that could not be made: the message is safe to show in the group. */
export class ActionFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionFailedError";
  }
}

export type ExecuteDeps = {
  manage: GuardDeps;
  treasuries: Pick<TreasuryRepository, "setLabel">;
  /** The vote-drafts feature's own entry point: it re-checks that the rule is broken now. */
  draftVote: (target: TreasuryTarget, ruleId: string) => Promise<DraftOutcome>;
  /** Notes each change in the activity log (ops feature); absent: nothing is recorded. */
  record?: RecordActivity;
  /** Where a vote's Vote and Open in Squads buttons point; absent: a vote reply gets no buttons. */
  voteLinks?: VoteLinkConfig;
};

/** What the group is told once the change is made: the line, and link buttons under it (a vote's). */
export type ActionReply = { line: string; buttons: UrlButton[] };

type Done = ActionReply & { /** What to log; null when nothing new was made (a vote that was already open). */ event: Pick<ActivityInput, "action" | "detail"> | null };
const detailOf = (text: string): string => text.slice(0, MAX_DETAIL);

/**
 * Makes one confirmed change on the group's treasury, the same way the web does, and logs it as done by
 * the Telegram user who tapped Save. Returns the line to show (with a vote's buttons); throws ActionFailedError with a reason that is safe to show.
 */
export async function executeAction(deps: ExecuteDeps, target: TreasuryTarget, action: ProposedAction, by?: number): Promise<ActionReply> {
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
  return { line: done.line, buttons: done.buttons };
}

async function run(deps: ExecuteDeps, target: TreasuryTarget, action: ProposedAction): Promise<Done> {
  switch (action.kind) {
    case "add_rule":
      // addRule checks the check and its numbers again: the stored JSON is not trusted.
      await addRule(deps.manage, target, { text: action.text, check: action.check, addedBy: "you" });
      return { line: `Added: "${action.text}"`, buttons: [], event: { action: "rule_add", detail: detailOf(action.text) } };
    case "set_rule_enabled":
      await setRuleEnabled(deps.manage, target, action.ruleId, action.enabled);
      return { line: `${action.enabled ? "Resumed" : "Paused"}: "${action.ruleText}"`, buttons: [], event: { action: action.enabled ? "rule_resume" : "rule_pause", detail: detailOf(action.ruleText) } };
    case "delete_rule":
      await deleteRule(deps.manage, target, action.ruleId);
      return { line: `Deleted: "${action.ruleText}"`, buttons: [], event: { action: "rule_delete", detail: detailOf(action.ruleText) } };
    case "rename":
      await renameTreasury({ treasuries: deps.treasuries }, target, action.label);
      return { line: `Treasury renamed to "${action.label}"`, buttons: [], event: { action: "rename", detail: detailOf(action.label) } };
    case "draft_vote": {
      const outcome = await deps.draftVote(target, action.ruleId);
      // A suggestion put nothing on chain: nothing to log as a drafted vote.
      return { ...voteReply(outcome, target, deps.voteLinks), event: outcome.status === "drafted" ? { action: "vote_draft", detail: detailOf(action.ruleText) } : null };
    }
  }
}

/**
 * "Vote drafted" or "A vote for this rule is already open", what the vote does (in full), its link, and the
 * Vote / Open in Squads buttons. Each line is only there when the draft carries its data.
 */
function voteReply(outcome: DraftOutcome, target: TreasuryTarget, links: VoteLinkConfig | undefined): ActionReply {
  if (outcome.status === "refused") throw new ActionFailedError(outcome.reason);
  if (isSuggestion(outcome)) {
    // Level 1: "Thresh suggests: sell X for about Y." / "Nothing has been traded yet." (never "Vote drafted"), and a Create proposal
    // button to its page; where no button can open it, the link goes in the text.
    const buttons = links ? suggestionButtons(links, { suggestionId: outcome.suggestion.suggestionId, address: target.address, network: target.network }) : [];
    const link = buttons.length === 0 && links ? `${links.appBaseUrl.replace(/\/+$/, "")}${outcome.suggestion.path}` : null;
    return { line: suggestionMessage(outcome.suggestion, link), buttons };
  }
  const { draft } = outcome;
  const link = draftLink(draft.signature, draft.proposalPda, draft.network);
  const lead = outcome.status === "already_open" ? "A vote for this rule is already open" : "Vote drafted";
  const heading = `${lead} (proposal ${draft.transactionIndex}, ${draft.proposal?.approvals ?? "?"} of ${draft.threshold} votes)`;
  const line = [heading, ...voteWhatLines(draft), link, ...(target.network === "mainnet" ? [MAINNET_VOTE_WARNING] : [])].join("\n");
  const buttons = links && draft.draftId ? voteButtons(links, { draftId: draft.draftId, address: target.address, network: target.network }) : [];
  return { line, buttons };
}

/** What the vote does, as plain lines: the swap and the rule's reading, or the stand-in transfer, or the memo. */
function voteWhatLines(draft: VoteDraft): string[] {
  if (draft.swap) {
    const lines = [`Swap ${draft.swap.sell} → ${draft.swap.receive} (at least ${draft.swap.minimumReceive})`];
    if (draft.swap.projected) lines.push(`Rule reads ${formatPct(draft.swap.projected.quoted)} at the quoted output, ${formatPct(draft.swap.projected.minimum)} at the minimum.`);
    lines.push(`${STALE_QUOTE_LINE[0].toUpperCase()}${STALE_QUOTE_LINE.slice(1)}.`);
    return lines;
  }
  const lines: string[] = [];
  if (draft.transfer) lines.push(`Stand-in transfer: ${formatSol(draft.transfer.lamports)} to ${shortenAddress(draft.transfer.destination)}`);
  if (draft.action === "memo") lines.push("Memo only: no funds move");
  if (!draft.transfer && draft.memo) lines.push(draft.memo);
  return lines;
}
