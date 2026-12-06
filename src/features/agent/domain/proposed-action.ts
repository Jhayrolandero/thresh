import { z } from "zod";

import type { Check } from "@/features/rules/domain/check";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";

/**
 * A change Thresh proposed in a group chat. The model only proposes: nothing
 * is saved until an admin confirms it (the telegram feature stores it as a
 * pending action and runs it on Save). Everything the confirmation shows is
 * written from these fields, never from the model's prose.
 */
export type ProposedAction =
  | { kind: "add_rule"; text: string; check: Check; preview: string; note: string | null }
  | { kind: "set_rule_enabled"; ruleId: string; ruleText: string; enabled: boolean }
  | { kind: "delete_rule"; ruleId: string; ruleText: string }
  | { kind: "rename"; label: string }
  | { kind: "draft_vote"; ruleId: string; ruleText: string; network: (typeof SOLANA_NETWORKS)[number] };

export type ProposedActionKind = ProposedAction["kind"];

/**
 * The stored form, read back when an admin taps Save. The check is only
 * checked as JSON here: it is parsed again by the rules feature when saved.
 */
export const proposedActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("add_rule"), text: z.string(), check: z.unknown(), preview: z.string(), note: z.string().nullable() }),
  z.object({ kind: z.literal("set_rule_enabled"), ruleId: z.string(), ruleText: z.string(), enabled: z.boolean() }),
  z.object({ kind: z.literal("delete_rule"), ruleId: z.string(), ruleText: z.string() }),
  z.object({ kind: z.literal("rename"), label: z.string() }),
  z.object({ kind: z.literal("draft_vote"), ruleId: z.string(), ruleText: z.string(), network: z.enum(SOLANA_NETWORKS) }),
]);

/** What a rule change asks for. */
export const RULE_CHANGES = ["pause", "resume", "delete"] as const;
export type RuleChange = (typeof RULE_CHANGES)[number];

/** Proposals from one message; more is a runaway model. */
export const MAX_PROPOSED_ACTIONS = 4;

/** The proposal that pauses, resumes or deletes a rule (the rule's id and words are ours, never the model's). */
export function changeAction(change: RuleChange, rule: { id: string; text: string }): ProposedAction {
  return change === "delete" ? { kind: "delete_rule", ruleId: rule.id, ruleText: rule.text } : { kind: "set_rule_enabled", ruleId: rule.id, ruleText: rule.text, enabled: change === "resume" };
}

/** What a member asked for when more than one rule fits: a vote (a fix), or one of the rule changes. */
export const RULE_CHOICE_ACTIONS = ["vote", ...RULE_CHANGES] as const;
export type RuleChoiceAction = (typeof RULE_CHOICE_ACTIONS)[number];

/** Rules offered as buttons at once; more is a runaway model (and a wall of buttons). */
export const MAX_CHOICE_RULES = 6;

/**
 * More than one rule fits what a member asked for: the group is shown one button per rule instead of the
 * model asking in text. The rules are the ones list_rules or rule_status returned this turn (ids and words
 * are ours, never the model's); all are of one treasury, on `network`.
 */
export type RuleChoice = { action: RuleChoiceAction; network: (typeof SOLANA_NETWORKS)[number]; rules: { id: string; text: string; reading?: string | null }[] };
