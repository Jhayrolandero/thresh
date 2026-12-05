import { MAINNET_VOTE_WARNING } from "@/features/vote-drafts/domain/vote-draft";
import type { ProposedAction } from "@/features/agent/domain/proposed-action";

/** A proposed change waits this long for an admin's tap (brief: 10 minutes). */
export const ACTION_TTL_MS = 10 * 60 * 1000;

/** pending: waiting for a tap; running: Save was tapped and the change is being made; saved / failed: how it ended; cancelled / expired: nothing was changed. */
export const ACTION_STATUSES = ["pending", "running", "saved", "failed", "cancelled", "expired"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

/** A change waiting in a group for an admin to tap Save or Cancel. One use: the first tap wins. */
export type PendingAction = {
  id: string;
  treasuryId: string;
  chatId: number;
  /** The admin who asked. Any admin may tap (our choice, to confirm with the user). */
  requestedBy: number;
  action: ProposedAction;
  status: ActionStatus;
  /** The bot message with the buttons; null until it is sent. */
  messageId: number | null;
  expiresAt: Date;
};

/** "tc:" + a treasury's uuid is 39 bytes. The request itself is read back from the message the button is on. */
export const treasuryChoiceData = (treasuryId: string): string => `tc:${treasuryId}`;

const TREASURY_CHOICE = /^tc:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** The treasury a "Which treasury?" button stands for; null for any other data. */
export function parseTreasuryChoiceData(data: string): string | null {
  return TREASURY_CHOICE.exec(data)?.[1] ?? null;
}

export type ActionChoice = "save" | "cancel";

/** Telegram allows 64 bytes of callback data: "ta:" + a uuid + ":s" is 41. */
export const callbackData = (id: string, choice: ActionChoice): string => `ta:${id}:${choice === "save" ? "s" : "c"}`;

const CALLBACK = /^ta:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([sc])$/;

export function parseCallbackData(data: string): { id: string; choice: ActionChoice } | null {
  const match = CALLBACK.exec(data);
  return match ? { id: match[1], choice: match[2] === "s" ? "save" : "cancel" } : null;
}

/**
 * What the group sees before anything changes, written from the proposal alone
 * (never from the model's prose): the "I'll check: …" line for a rule, the
 * vote's plain summary for a vote.
 */
export function proposalText(action: ProposedAction): string {
  switch (action.kind) {
    case "add_rule":
      return [`Add this rule?`, `"${action.text}"`, action.preview, ...(action.note ? [action.note] : [])].join("\n");
    case "set_rule_enabled":
      return `${action.enabled ? "Resume" : "Pause"} this rule?\n"${action.ruleText}"`;
    case "delete_rule":
      return `Delete this rule?\n"${action.ruleText}"`;
    case "rename":
      return `Rename the treasury to "${action.label}"?`;
    case "draft_vote":
      return [
        "Draft a Squads vote for this broken rule?",
        `"${action.ruleText}"`,
        "Members still approve it in Squads. Thresh can't approve or execute it.",
        ...(action.network === "mainnet" ? [MAINNET_VOTE_WARNING] : []),
      ].join("\n");
  }
}

/** Under every proposal, so the group knows who may tap and for how long. */
export const PROPOSAL_FOOTER = "A group admin can tap Save or Cancel. This expires in 10 minutes.";

export const savedText = (by: string, detail: string): string => `Saved by ${by}\n${detail}`;
export const cancelledText = (by: string): string => `Cancelled by ${by}`;
export const EXPIRED_TEXT = "Expired. Nothing was changed. Ask again if you still want it.";
export const failedText = (reason: string): string => `Couldn't save: ${reason}`;
