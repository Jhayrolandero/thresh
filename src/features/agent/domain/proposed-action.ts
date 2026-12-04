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
