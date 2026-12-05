/** What the bot says. Plain text: it is sent with no parse mode, so nothing in it needs escaping. */
export const BOT_USERNAME_DEFAULT = "thresh_treasury_bot";

export function linkedLine(treasuryLabel: string): string {
  return `Linked to ${treasuryLabel}. I'll post payments out, big price moves and broken rules here. Mention me to ask anything. I can't move money.`;
}

export function alreadyLinkedLine(treasuryLabel: string): string {
  return `This group is already linked to ${treasuryLabel}. Mention me to ask anything.`;
}

export const BAD_CODE_LINE =
  "That code didn't work. It may have expired or been used already. Open your treasury's Alerts tab for a fresh one, then send /link and the code here.";
export const NO_CODE_LINE = "Send /link and the code from your treasury's Alerts tab, like /link 7GK2-4821.";
export const LINK_FAILED_LINE = "I couldn't save that link. Try again in a moment.";
export const PRIVATE_CHAT_LINE =
  "I work inside Telegram groups. Open your treasury's Alerts tab, press \"Add to a Telegram group\" and pick your group. Or add me to a group yourself and send /link with the code from that tab.";
export const NOT_LINKED_LINE = "This group isn't linked to a treasury yet. Open your treasury's Alerts tab to get a link code.";
export const EMPTY_QUESTION_LINE = "Ask me about the treasury, for example what it holds.";
export const BUSY_LINE = "Still working on the last question. One moment.";
export const HOURLY_LINE = "That's 20 questions this hour for this group. Try again a little later.";
export const ANSWER_FAILED_LINE = "Thresh hit an error. Try again in a moment.";
export const NOT_ADMIN_LINE = "Only group admins can change Thresh's rules.";
export const ADMIN_CHECK_FAILED_LINE = "I couldn't check who's an admin just now, so I changed nothing. Try again in a moment.";
export const NOT_ADMIN_TAP_LINE = "Only group admins can do that.";
export const STALE_BUTTON_LINE = "This request is no longer available.";
export const HANDLED_LINE = "Already handled.";
export const EXPIRED_TAP_LINE = "This request expired.";
export const UNLINKED_TAP_LINE = "This group isn't linked to that treasury any more.";
export const SAVING_LINE = "Saving…";
export const CANCELLED_TAP_LINE = "Cancelled.";
