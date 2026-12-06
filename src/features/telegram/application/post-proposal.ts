import type { ProposedAction } from "@/features/agent/domain/proposed-action";

import type { TelegramRepository } from "../data/telegram-repository";
import { headed } from "../domain/copy";
import { ACTION_TTL_MS, PROPOSAL_FOOTER, callbackData, proposalText } from "../domain/pending-action";
import type { TelegramApi } from "../domain/telegram-api";

export type ProposalDeps = {
  api: Pick<TelegramApi, "sendWithButtons">;
  telegram: Pick<TelegramRepository, "createAction" | "setActionMessage"> & Partial<Pick<TelegramRepository, "createActionOnce">>;
  now: () => number;
};

/**
 * One proposed change, stored and shown with Save and Cancel: nothing changes until an admin taps. Used by a
 * member's answer and by a tap on a "Which rule?" button, so both read the same. With a request key the
 * proposal is stored once under it, and one whose buttons an earlier attempt already sent is not sent again.
 * onSent runs after the buttons went out. Returns the text the group saw.
 */
export async function postProposal(
  deps: ProposalDeps,
  input: { treasuryId: string; chatId: number; requestedBy: number; action: ProposedAction; replyToMessageId: number; heading: string | null; requestKey?: string; onSent?: () => Promise<void> },
): Promise<string> {
  const { requestKey, heading, replyToMessageId, onSent, ...stored } = input;
  const row = { ...stored, expiresAt: new Date(deps.now() + ACTION_TTL_MS) };
  const pending = requestKey && deps.telegram.createActionOnce ? await deps.telegram.createActionOnce({ ...row, requestKey }) : await deps.telegram.createAction(row);
  const shown = headed(heading, `${proposalText(input.action)}\n\n${PROPOSAL_FOOTER}`);
  if (pending.messageId !== null) return shown;
  const sent = await deps.api.sendWithButtons(input.chatId, shown, { replyToMessageId, save: callbackData(pending.id, "save"), cancel: callbackData(pending.id, "cancel") });
  await onSent?.();
  await deps.telegram.setActionMessage(pending.id, sent);
  return shown;
}
