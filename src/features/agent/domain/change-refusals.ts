import { noKeyReason } from "@/features/vote-drafts/domain/proposer-permission";
import { MAX_CHOICE_RULES, MAX_PROPOSED_ACTIONS } from "./proposed-action";

/**
 * What draft_vote, change_rule and choose_rule say when they refuse. One place for the words: the session
 * returns them to the model, and the run's tool trace (tool-trace.ts) keeps a refusal's text only when it is
 * one of these, our own fixed sentences, never text that came from a provider or the model.
 */
export const CHANGE_REFUSALS = {
  voteNeedsListedRule: "Only a rule id list_rules returned in this turn can get a vote.",
  changeNeedsListedRule: "Only a rule id list_rules returned in this turn can be changed.",
  oneVotePerMessage: "One vote per message.",
  notBroken: "That rule isn't broken now, so there is nothing to draft a vote for.",
  tooManyChanges: `At most ${MAX_PROPOSED_ACTIONS} changes per message.`,
  alreadyProposed: "That change is already proposed in this message.",
  oneRenamePerMessage: "One rename per message.",
  choiceUnavailable: "Offering a choice of rules isn't available here.",
  oneChoicePerMessage: "One choice of rules per message.",
  choiceNeedsListedRules: "Only rule ids list_rules or rule_status returned in this turn can be offered.",
  noneBroken: "None of those rules is broken now, so there is nothing to draft a vote for.",
  tooManyToChoose: `At most ${MAX_CHOICE_RULES} rules can be offered at once: ask the member which kind of rule they mean.`,
} as const;

/** The no-key refusals (one per network) are ours too: a vote tool may return either, so both are kept. */
const KNOWN: ReadonlySet<string> = new Set([...Object.values(CHANGE_REFUSALS), noKeyReason("devnet"), noKeyReason("mainnet")]);

export const isChangeRefusal = (text: string): boolean => KNOWN.has(text);
