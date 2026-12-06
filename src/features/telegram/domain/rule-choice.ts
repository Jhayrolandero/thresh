import { changeAction, type ProposedAction, type RuleChoiceAction } from "@/features/agent/domain/proposed-action";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { chooseChangeRuleLine, chooseVoteRuleLine } from "./copy";
import type { ChoiceStatus } from "./treasury-choice";

/** One candidate rule: our own id, words and reading (list_rules / rule_status), never the model's. The reading is the dashboard's "Now" value ("SOL 78%"), when known. */
export type ChoiceRule = { id: string; text: string; reading?: string | null };

/** A button on the picker: buttons with the same row share one row; without a row, each has its own. */
export type ChoiceButton = { label: string; data: string; row?: number };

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

/** Numbered buttons per row: more than this many rules wrap to rows of this size. */
const BUTTONS_PER_ROW = 4;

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
 * One numbered button per rule (the number is its place in the message), then "Both" / "All N" for a vote.
 * Up to four rules share one row with that button; more wrap to rows of four, and Both / All N gets the row after them.
 */
export function ruleChoiceButtons(choiceId: string, action: RuleChoiceAction, rules: readonly ChoiceRule[]): ChoiceButton[] {
  const wrap = rules.length > BUTTONS_PER_ROW;
  const buttons = rules.map((_, i) => ({ label: `${i + 1}`, data: pickRuleData(choiceId, i), row: wrap ? Math.floor(i / BUTTONS_PER_ROW) : 0 }));
  if (action !== "vote" || rules.length < 2) return buttons;
  return [...buttons, { label: allLabel(rules.length), data: pickAllData(choiceId), row: wrap ? Math.ceil(rules.length / BUTTONS_PER_ROW) : 0 }];
}

/** One numbered line per rule, with its reading in brackets ("now 22%") when it is known. */
export const ruleListText = (rules: readonly ChoiceRule[]): string => rules.map((rule, i) => `${i + 1}. ${rule.text}${rule.reading ? ` (now ${rule.reading})` : ""}`).join("\n");

/** What the question message says: the question, then the numbered rules. */
export const ruleChoiceText = (action: RuleChoiceAction, rules: readonly ChoiceRule[]): string =>
  `${action === "vote" ? chooseVoteRuleLine(rules.length) : chooseChangeRuleLine(action)}\n\n${ruleListText(rules)}`;

/** The proposal for one rule, as if the member had named it. */
export function actionFor(action: RuleChoiceAction, rule: ChoiceRule, network: SolanaNetwork): ProposedAction {
  if (action === "vote") return { kind: "draft_vote", ruleId: rule.id, ruleText: rule.text, network };
  return changeAction(action, rule);
}
