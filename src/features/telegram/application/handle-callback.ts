import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { TreasuryTarget } from "@/features/rules/application/manage-rules";
import { treasuryLabel } from "@/features/treasury/domain/treasury-label";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { TelegramRepository } from "../data/telegram-repository";
import {
  CANCELLED_TAP_LINE,
  EXPIRED_TAP_LINE,
  HANDLED_LINE,
  NOT_ADMIN_TAP_LINE,
  ADMIN_CHECK_FAILED_LINE,
  REQUEST_GONE_LINE,
  SAVING_LINE,
  STALE_BUTTON_LINE,
  UNLINKED_TAP_LINE,
  headed,
  pickedTreasuryLine,
  treasuryHeading,
} from "../domain/copy";
import { EXPIRED_TEXT, cancelledText, failedText, parseCallbackData, parseTreasuryChoiceData, savedText, type PendingAction } from "../domain/pending-action";
import { senderLabel, type IncomingCallback, type IncomingMessage } from "../domain/telegram-message";
import { ActionFailedError } from "./execute-action";
import type { TelegramApi } from "./handle-message";

export type CallbackHandlerDeps = {
  api: TelegramApi;
  telegram: Pick<TelegramRepository, "listByChat" | "getAction" | "claimAction" | "finishAction" | "expireAction">;
  treasuries: Pick<TreasuryRepository, "getById">;
  /** Makes the confirmed change (done by the Telegram user who tapped Save); throws ActionFailedError with a reason safe to show. */
  execute: (target: TreasuryTarget, action: PendingAction["action"], by: number) => Promise<string>;
  /** Continues a member's question for the treasury a "Which treasury?" button picked (the message handler's resume). */
  resume?: (request: IncomingMessage, treasuryId: string) => Promise<void>;
  now: () => number;
  /** Where Save's work runs (see MessageHandlerDeps.background): a vote can take a while, the tap is answered first. */
  background?: (work: Promise<void>) => void;
};

/**
 * A tap on Save, Cancel or a "Which treasury?" button. Only a group admin's tap counts (checked now, not
 * when the request was made), any admin's, and only the first: the action is
 * claimed with one statement before anything is changed. Every tap is
 * answered so the button stops spinning. A treasury button needs no admin: it
 * only continues the question (the message handler still asks an admin for any
 * change, and Save stays an admin's).
 */
export function createCallbackHandler(deps: CallbackHandlerDeps) {
  const background = deps.background ?? ((work: Promise<void>) => void work);
  const answer = (id: string, text?: string, alert = false) => deps.api.answerCallback(id, text, { alert }).catch(() => {});
  const edit = (chatId: number, messageId: number, text: string) => deps.api.editMessage(chatId, messageId, text).catch(() => {});

  async function isAdmin(callback: IncomingCallback): Promise<boolean | "unknown"> {
    try {
      return await deps.api.isAdmin(callback.chatId, callback.from.id);
    } catch {
      return "unknown";
    }
  }

  /** The treasury's name as the first line, when the group follows several treasuries; null otherwise. */
  async function headingOf(chatId: number, treasuryId: string): Promise<string | null> {
    try {
      const links = await deps.telegram.listByChat(chatId);
      if (links.length < 2) return null;
      const treasury = await deps.treasuries.getById(treasuryId);
      return treasury ? treasuryHeading(treasuryLabel(treasury)) : null;
    } catch {
      return null;
    }
  }

  /** The action's own message is edited, wherever the tap came from. */
  async function expire(action: PendingAction, callback: IncomingCallback, now: Date) {
    // Only the tap that moved it to expired may say so: a tap that raced a Save would overwrite "Saved".
    if (!(await deps.telegram.expireAction(action.id, now))) return void (await answer(callback.id, HANDLED_LINE));
    await edit(action.chatId, action.messageId ?? callback.messageId, headed(await headingOf(action.chatId, action.treasuryId), EXPIRED_TEXT));
    await answer(callback.id, EXPIRED_TAP_LINE, true);
  }

  async function save(action: PendingAction, callback: IncomingCallback, now: Date) {
    // Any of the group's links will do: a group may follow several treasuries.
    const links = await deps.telegram.listByChat(callback.chatId);
    if (!links.some((link) => link.treasuryId === action.treasuryId)) return answer(callback.id, UNLINKED_TAP_LINE, true);
    const claimed = await deps.telegram.claimAction(action.id, "running", callback.from.id, now);
    if (!claimed) return answer(callback.id, HANDLED_LINE);
    await answer(callback.id, SAVING_LINE);
    background(finish(claimed, callback));
  }

  async function finish(action: PendingAction, callback: IncomingCallback) {
    const messageId = action.messageId ?? callback.messageId;
    let detail: string;
    const heading = await headingOf(action.chatId, action.treasuryId);
    try {
      const treasury = await deps.treasuries.getById(action.treasuryId);
      if (!treasury) throw new ActionFailedError("this treasury isn't watched any more.");
      detail = await deps.execute({ address: treasury.address, network: treasury.network }, action.action, callback.from.id);
    } catch (error) {
      await deps.telegram.finishAction(action.id, "failed", new Date(deps.now())).catch(() => {});
      const reason = error instanceof ActionFailedError ? error.message : "something went wrong. Nothing was confirmed.";
      return void (await edit(action.chatId, messageId, headed(heading, failedText(reason))));
    }
    // The change is made: whatever happens to the bookkeeping, the group must not be told it failed.
    await deps.telegram.finishAction(action.id, "saved", new Date(deps.now())).catch(() => {});
    await edit(action.chatId, messageId, headed(heading, savedText(senderLabel(callback.from), detail)));
  }

  /** A "Which treasury?" button: its message becomes "Asking about X." and the member's question continues for X. */
  async function pickTreasury(treasuryId: string, callback: IncomingCallback) {
    const { request } = callback;
    const { resume } = deps;
    // The question is read back from the message the button answers; when that is gone there is nothing to continue.
    if (!request || !resume) return void (await answer(callback.id, REQUEST_GONE_LINE, true));
    const links = await deps.telegram.listByChat(callback.chatId);
    const treasury: WatchedTreasury | null = links.some((l) => l.treasuryId === treasuryId) ? await deps.treasuries.getById(treasuryId) : null;
    if (!treasury) return void (await answer(callback.id, UNLINKED_TAP_LINE, true));
    await answer(callback.id);
    await edit(callback.chatId, callback.messageId, pickedTreasuryLine(treasuryLabel(treasury)));
    await resume(request, treasury.id);
  }

  return async function handleCallback(callback: IncomingCallback): Promise<void> {
    const picked = parseTreasuryChoiceData(callback.data);
    if (picked) return pickTreasury(picked, callback);
    const parsed = parseCallbackData(callback.data);
    if (!parsed) return void (await answer(callback.id));
    const action = await deps.telegram.getAction(parsed.id);
    // A button belongs to the group it was sent in: a copied or forwarded one does nothing elsewhere.
    if (!action || action.chatId !== callback.chatId) return void (await answer(callback.id, STALE_BUTTON_LINE, true));

    // Admin first, so a member's tap uses nothing up.
    const admin = await isAdmin(callback);
    if (admin === "unknown") return void (await answer(callback.id, ADMIN_CHECK_FAILED_LINE, true));
    if (!admin) return void (await answer(callback.id, NOT_ADMIN_TAP_LINE, true));

    const now = new Date(deps.now());
    if (action.status !== "pending") return void (await answer(callback.id, HANDLED_LINE));
    if (action.expiresAt <= now) return expire(action, callback, now);

    if (parsed.choice === "save") return save(action, callback, now);
    const claimed = await deps.telegram.claimAction(action.id, "cancelled", callback.from.id, now);
    if (!claimed) return void (await answer(callback.id, HANDLED_LINE));
    await edit(action.chatId, action.messageId ?? callback.messageId, headed(await headingOf(action.chatId, action.treasuryId), cancelledText(senderLabel(callback.from))));
    await answer(callback.id, CANCELLED_TAP_LINE);
  };
}

export type CallbackHandler = ReturnType<typeof createCallbackHandler>;
