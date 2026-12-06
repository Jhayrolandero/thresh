import type { RuleChange, RuleChoiceAction } from "@/features/agent/domain/proposed-action";

/** What the bot says. Plain text: it is sent with no parse mode, so nothing in it needs escaping. */
export const BOT_USERNAME_DEFAULT = "thresh_treasury_bot";

export function linkedLine(treasuryLabel: string): string {
  return `Linked to ${treasuryLabel}. I'll post payments out, big price moves and broken rules here. Mention me to ask anything. I can't move money.`;
}

export function alreadyLinkedLine(treasuryLabel: string): string {
  return `This group is already linked to ${treasuryLabel}. Mention me to ask anything.`;
}

/** A group that already follows several treasuries got a used code again. */
export function alreadyLinkedManyLine(treasuryLabels: readonly string[]): string {
  return `This group already follows ${treasuryLabels.length} treasuries: ${treasuryLabels.join(", ")}. Mention me to ask anything.`;
}

/** A group's second (or later) treasury was linked; the first one's line stays linkedLine. */
export function followsManyLine(treasuryLabel: string, count: number): string {
  return `Linked to ${treasuryLabel}. This group now follows ${count} treasuries.`;
}

export const BAD_CODE_LINE =
  "That code didn't work. It may have expired or been used already. Open your treasury's Alerts tab for a fresh one, then send /link and the code here.";
export const NO_CODE_LINE = "Send /link and the code from your treasury's Alerts tab, like /link 7GK2-4821.";
export const LINK_FAILED_LINE = "I couldn't save that link. Try again in a moment.";
export const PRIVATE_CHAT_LINE =
  "I work inside Telegram groups. Open your treasury's Alerts tab, press \"Add to a Telegram group\" and pick your group. Or add me to a group yourself and send /link with the code from that tab.";
export const NOT_LINKED_LINE = "This group isn't linked to a treasury yet. Open your treasury's Alerts tab to get a link code.";
export const EMPTY_QUESTION_LINE = "Ask me about the treasury, for example what it holds.";
/** A question that waits its turn behind the one being answered (user, 2026-12-05: queue, don't drop). */
export const QUEUED_LINE = "Queued. Thresh will get to this right after the current question.";
/** A question whose run died mid-answer, closed when its lease passed: never answered twice, so the member is asked to ask again (review, 2026-12-05). */
export const LOST_LINE = "Thresh lost track of this question. Please ask again.";
export const HOURLY_LINE = "That's 20 questions this hour for this group. Try again a little later.";
/** The reply posted while a question is being answered; it is deleted when the answer arrives. */
export const PLACEHOLDER_LINE = "Thresh is on it…";
/** What the placeholder is edited to when it cannot be deleted and the answer comes as buttons below it. */
export const PLACEHOLDER_DONE_LINE = "Done, here it is:";
export const ANSWER_FAILED_LINE = "Thresh hit an error. Try again in a moment.";
export const NOT_ADMIN_LINE = "Only group admins can change Thresh's rules.";
export const ADMIN_CHECK_FAILED_LINE = "I couldn't check who's an admin just now, so I changed nothing. Try again in a moment.";
export const NOT_ADMIN_TAP_LINE = "Only group admins can do that.";
export const STALE_BUTTON_LINE = "This request is no longer available.";
export const HANDLED_LINE = "Already handled.";
export const EXPIRED_TAP_LINE = "This request expired.";
export const UNLINKED_TAP_LINE = "This group isn't linked to that treasury any more.";
export const CHOOSE_TREASURY_LINE = "Which treasury?";
export const REQUEST_GONE_LINE = "I can't find that question any more. Ask it again.";
/** What the "Which treasury?" message becomes once a button is tapped (its buttons go). */
export const pickedTreasuryLine = (treasuryLabel: string): string => `Asking about ${treasuryLabel}.`;

/** The "Which rule?" question for a vote (copy: user, 2026-12-06). */
export const chooseVoteRuleLine = (count: number): string => `${count} rules are broken. Which one should the vote fix?`;
/** The "Which rule?" question for a pause, resume or delete. */
export const chooseChangeRuleLine = (change: RuleChange): string => `Which rule should I ${change}?`;
const RULE_LINE_VERBS: Record<RuleChange, string> = { pause: "Pausing", resume: "Resuming", delete: "Deleting" };
/** What the "Which rule?" message adds once a button is tapped (its buttons go): the picked rules, numbered as in the list, cut short to fit. */
export const pickedRuleLine = (action: RuleChoiceAction, picks: readonly { number: number; text: string }[]): string => {
  const rules = picks.map(({ number, text }) => `${number}. ${text.length <= 120 ? text : `${text.slice(0, 119)}…`}`).join("; ");
  return action === "vote" ? `Drafting ${picks.length === 1 ? "a vote" : "votes"} for: ${rules}` : `${RULE_LINE_VERBS[action]}: ${rules}`;
};

/**
 * The first line of a proposal, answer, alert or result in a group that follows
 * several treasuries, so the group always sees which one. A group with one
 * treasury gets nothing added.
 */
export const treasuryHeading = (treasuryLabel: string): string => `[${treasuryLabel}]`;
export const headed = (heading: string | null, text: string): string => (heading ? `${heading}\n${text}` : text);

export const SAVING_LINE = "Saving…";
export const CANCELLED_TAP_LINE = "Cancelled.";
