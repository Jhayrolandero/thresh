import { changeAction, type ProposedAction, type RuleChoiceAction } from "@/features/agent/domain/proposed-action";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { ChoiceStatus } from "./treasury-choice";

/** One candidate rule: our own id and words (list_rules / rule_status), never the model's. */
export type ChoiceRule = { id: string; text: string };

/** A "Which rule?" question waiting for a tap, kept in the same table as the treasury question (see schema). */
export type RuleChoiceRequest = {
  kind: "vote_rule" | "change_rule";
  id: string;
  chatId: number;
  /** The admin who asked: the proposals that follow are theirs. */
  askedBy: number | null;
  /** The member's message (the proposals reply to it). */
  messageId: number;
  treasuryId: string;
  network: SolanaNetwork;
  action: RuleChoiceAction;
  rules: ChoiceRule[];
  /** The bot message the buttons are on; null until it is sent. */
  pickerMessageId: number | null;
  status: ChoiceStatus;
  expiresAt: Date;
};

/** A vote is its own kind; pause, resume and delete share the other. */
export const choiceKindOf = (action: RuleChoiceAction): RuleChoiceRequest["kind"] => (action === "vote" ? "vote_rule" : "change_rule");

/** Button text up to this long: Telegram shows about this much of a button in a group. */
export const MAX_RULE_BUTTON = 30;
const clip = (text: string, room: number): string => (text.length <= room ? text : `${text.slice(0, Math.max(1, room - 1)).trimEnd()}…`);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PICK_RULE = new RegExp(`^rc:(${UUID}):(\\d{1,2})$`);
const PICK_ALL = new RegExp(`^ra:(${UUID})$`);

/** Telegram allows 64 bytes of callback data: "rc:" + a uuid + ":" + 1 or 2 digits is at most 42; "ra:" + a uuid is 39. */
export const pickRuleData = (choiceId: string, position: number): string => `rc:${choiceId}:${position}`;
export const pickAllData = (choiceId: string): string => `ra:${choiceId}`;

export function parsePickRuleData(data: string): { choiceId: string; position: number } | null {
  const match = PICK_RULE.exec(data);
  return match ? { choiceId: match[1], position: Number(match[2]) } : null;
}

export function parsePickAllData(data: string): { choiceId: string } | null {
  const match = PICK_ALL.exec(data);
  return match ? { choiceId: match[1] } : null;
}

/** "Both" for two rules, "All 3" for more: only a vote gets one (each rule gets its own proposal and its own admin Save). */
export const allLabel = (count: number): string => (count === 2 ? "Both" : `All ${count}`);

/**
 * One button per rule, then "Both" / "All N" for a vote. Labels are the start of the rule's words; rules that
 * would read the same once cut get their number in front, so the buttons stay apart.
 */
export function ruleChoiceButtons(choiceId: string, action: RuleChoiceAction, rules: readonly ChoiceRule[]): { label: string; data: string }[] {
  const cut = rules.map((rule) => clip(rule.text, MAX_RULE_BUTTON));
  const numbered = new Set(cut).size < cut.length;
  const buttons = rules.map((_, i) => ({ label: numbered ? `${i + 1}. ${clip(rules[i].text, MAX_RULE_BUTTON - 3)}` : cut[i], data: pickRuleData(choiceId, i) }));
  return action === "vote" && rules.length > 1 ? [...buttons, { label: allLabel(rules.length), data: pickAllData(choiceId) }] : buttons;
}

/** The proposal for one rule, as if the member had named it. */
export function actionFor(action: RuleChoiceAction, rule: ChoiceRule, network: SolanaNetwork): ProposedAction {
  if (action === "vote") return { kind: "draft_vote", ruleId: rule.id, ruleText: rule.text, network };
  return changeAction(action, rule);
}
