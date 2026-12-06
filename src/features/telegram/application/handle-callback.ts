import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { TreasuryTarget } from "@/features/rules/application/manage-rules";
import { treasuryLabel } from "@/features/treasury/domain/treasury-label";

import type { TelegramRepository } from "../data/telegram-repository";
import {
  CANCELLED_TAP_LINE,
  EXPIRED_TAP_LINE,
  HANDLED_LINE,
  NOT_ADMIN_TAP_LINE,
  ADMIN_CHECK_FAILED_LINE,
  ANSWER_FAILED_LINE,
  REQUEST_GONE_LINE,
  SAVING_LINE,
  STALE_BUTTON_LINE,
  UNLINKED_TAP_LINE,
  headed,
  pickedRuleLine,
  pickedTreasuryLine,
  treasuryHeading,
} from "../domain/copy";
import { EXPIRED_TEXT, UNCONFIRMED_TEXT, cancelledText, failedText, parseCallbackData, savedText, withOutcome, type PendingAction } from "../domain/pending-action";
import { actionFor, parsePickAllData, parsePickRuleData, ruleChoiceText, type RuleChoiceRequest } from "../domain/rule-choice";
import { senderLabel, type IncomingCallback } from "../domain/telegram-message";
import { choicePage, parseMoreData, parsePickData, type TreasuryChoiceRequest } from "../domain/treasury-choice";
import { ActionFailedError, type ActionReply } from "./execute-action";
import type { UrlButton } from "../domain/vote-buttons";
import { groupTreasuries } from "./group-treasuries";
import { postProposal } from "./post-proposal";
import type { TelegramApi } from "../domain/telegram-api";
import { CHOOSE_TREASURY_LINE } from "../domain/copy";

export type CallbackHandlerDeps = {
  api: TelegramApi;
  telegram: Pick<TelegramRepository, "listByChat" | "getChoice" | "claimChoice" | "getAction" | "claimAction" | "finishAction" | "expireAction" | "createAction" | "setActionMessage"> &
    Partial<Pick<TelegramRepository, "createActionOnce">>;
  treasuries: Pick<TreasuryRepository, "getById">;
  /** Makes the confirmed change (done by the Telegram user who tapped Save): the line to show and its link buttons; throws ActionFailedError with a reason safe to show. */
  execute: (target: TreasuryTarget, action: PendingAction["action"], by: number) => Promise<ActionReply>;
  /** Continues a member's kept question for the treasury a "Which treasury?" button picked (the message handler's resume); updateId is the tap's. */
  resume?: (choice: TreasuryChoiceRequest, treasuryId: string, updateId?: number) => Promise<void>;
  now: () => number;
  /**
   * Hands a claimed Save to whatever makes the change: the webhook starts a durable workflow run (a vote can
   * take a while, and the tap is answered first). Absent: it runs in this process (see background). A throw
   * means it could not be handed over: the action is marked failed and the group told.
   */
  dispatchSave?: (job: SaveJob) => Promise<void>;
  /** Where Save's work runs without dispatchSave (see MessageHandlerDeps.background). */
  background?: (work: Promise<void>) => void;
  /** The refusal for a vote on this network when this server has no proposer key for it, else null: a picked vote is answered with it, and nothing is posted. */
  voteRefusal?: (network: SolanaNetwork) => string | null;
};

/** A claimed Save, as plain JSON (a workflow run's input): the action (status "running") and the tap that claimed it. */
export type SaveJob = { actionId: string; callback: IncomingCallback };

type FinishDeps = Pick<CallbackHandlerDeps, "api" | "telegram" | "treasuries" | "execute" | "now">;

/** The treasury's name as the first line, when the group follows several treasuries; null otherwise. */
async function headingFor(deps: Pick<CallbackHandlerDeps, "telegram" | "treasuries">, chatId: number, treasuryId: string): Promise<string | null> {
  try {
    const links = await deps.telegram.listByChat(chatId);
    if (links.length < 2) return null;
    const treasury = await deps.treasuries.getById(treasuryId);
    return treasury ? treasuryHeading(treasuryLabel(treasury)) : null;
  } catch {
    return null;
  }
}

/**
 * Makes a claimed change and edits its message to say how it went (saved, or failed with a reason). Runs
 * once per claim: the claim (pending to running) already decided that this tap is the one. finishById is
 * the workflow step's entry: an action that is no longer "running" was finished already and is left alone.
 */
export function createActionFinisher(deps: FinishDeps) {
  const edit = (chatId: number, messageId: number, text: string, buttons?: readonly UrlButton[]) => deps.api.editMessage(chatId, messageId, text, buttons).catch(() => {});

  async function finish(action: PendingAction, callback: IncomingCallback) {
    const messageId = action.messageId ?? callback.messageId;
    let detail: ActionReply;
    const heading = await headingFor(deps, action.chatId, action.treasuryId);
    try {
      const treasury = await deps.treasuries.getById(action.treasuryId);
      if (!treasury) throw new ActionFailedError("this treasury isn't watched any more.");
      detail = await deps.execute({ address: treasury.address, network: treasury.network }, action.action, callback.from.id);
    } catch (error) {
      await deps.telegram.finishAction(action.id, "failed", new Date(deps.now())).catch(() => {});
      const reason = error instanceof ActionFailedError ? error.message : "something went wrong. Nothing was confirmed.";
      return void (await edit(action.chatId, messageId, withOutcome(action.action, heading, failedText(reason))));
    }
    // The change is made: whatever happens to the bookkeeping, the group must not be told it failed.
    await deps.telegram.finishAction(action.id, "saved", new Date(deps.now())).catch(() => {});
    await edit(action.chatId, messageId, withOutcome(action.action, heading, savedText(senderLabel(callback.from), detail.line)), detail.buttons);
  }

  async function finishById(actionId: string, callback: IncomingCallback) {
    const action = await deps.telegram.getAction(actionId);
    if (!action || action.status !== "running") return;
    await finish(action, callback);
  }

  /**
   * The run making the change died mid-way: whether it went through is unknown. An action still "running" is
   * marked failed and its message says to check Squads before trying again; one already finished is left alone.
   */
  async function unconfirmed(actionId: string, callback: IncomingCallback) {
    const action = await deps.telegram.getAction(actionId);
    if (!action || action.status !== "running") return;
    await deps.telegram.finishAction(action.id, "failed", new Date(deps.now()));
    await edit(action.chatId, action.messageId ?? callback.messageId, withOutcome(action.action, await headingFor(deps, action.chatId, action.treasuryId), UNCONFIRMED_TEXT));
  }

  return { finish, finishById, unconfirmed };
}

/**
 * A tap on Save, Cancel, a "Which treasury?" button or a "Which rule?" button. Only a group admin's tap counts (checked now, not
 * when the request was made), any admin's, and only the first: the action is
 * claimed with one statement before anything is changed. Every tap is
 * answered so the button stops spinning. A treasury or rule button needs no admin: it
 * only continues the question (an admin asked it, and Save stays an admin's).
 */
export function createCallbackHandler(deps: CallbackHandlerDeps) {
  const background = deps.background ?? ((work: Promise<void>) => void work);
  const answer = (id: string, text?: string, alert = false) => deps.api.answerCallback(id, text, { alert }).catch(() => {});
  const edit = (chatId: number, messageId: number, text: string, buttons?: readonly UrlButton[]) => deps.api.editMessage(chatId, messageId, text, buttons).catch(() => {});

  async function isAdmin(callback: IncomingCallback): Promise<boolean | "unknown"> {
    try {
      return await deps.api.isAdmin(callback.chatId, callback.from.id);
    } catch {
      return "unknown";
    }
  }

  const headingOf = (chatId: number, treasuryId: string) => headingFor(deps, chatId, treasuryId);
  const finisher = createActionFinisher(deps);

  /** The action's own message is edited, wherever the tap came from. */
  async function expire(action: PendingAction, callback: IncomingCallback, now: Date) {
    // Only the tap that moved it to expired may say so: a tap that raced a Save would overwrite "Saved".
    if (!(await deps.telegram.expireAction(action.id, now))) return void (await answer(callback.id, HANDLED_LINE));
    await edit(action.chatId, action.messageId ?? callback.messageId, withOutcome(action.action, await headingOf(action.chatId, action.treasuryId), EXPIRED_TEXT));
    await answer(callback.id, EXPIRED_TAP_LINE, true);
  }

  async function save(action: PendingAction, callback: IncomingCallback, now: Date) {
    // Any of the group's links will do: a group may follow several treasuries.
    const links = await deps.telegram.listByChat(callback.chatId);
    if (!links.some((link) => link.treasuryId === action.treasuryId)) return answer(callback.id, UNLINKED_TAP_LINE, true);
    const claimed = await deps.telegram.claimAction(action.id, "running", callback.from.id, now);
    if (!claimed) return answer(callback.id, HANDLED_LINE);
    await answer(callback.id, SAVING_LINE);
    if (!deps.dispatchSave) return background(finisher.finish(claimed, callback));
    try {
      await deps.dispatchSave({ actionId: claimed.id, callback });
    } catch {
      // Not handed over: nothing will make the change, so it must not stay "running".
      await deps.telegram.finishAction(claimed.id, "failed", new Date(deps.now())).catch(() => {});
      await edit(claimed.chatId, claimed.messageId ?? callback.messageId, withOutcome(claimed.action, await headingOf(claimed.chatId, claimed.treasuryId), failedText("something went wrong. Nothing was changed.")));
    }
  }

  /**
   * The kept question behind a "Which treasury?" button, when it can still be used: it belongs to this
   * group, has not run out (10 minutes) and has not been picked. Says why not to the tapper, and returns null.
   */
  async function usableChoice(choiceId: string, callback: IncomingCallback, kind: "treasury"): Promise<TreasuryChoiceRequest | null>;
  async function usableChoice(choiceId: string, callback: IncomingCallback, kind: "rule"): Promise<RuleChoiceRequest | null>;
  async function usableChoice(choiceId: string, callback: IncomingCallback, kind: "treasury" | "rule"): Promise<TreasuryChoiceRequest | RuleChoiceRequest | null> {
    const choice = await deps.telegram.getChoice(choiceId);
    // A rule question says "no longer available" for a button used up or run out; the treasury question keeps its own two lines.
    const gone = kind === "rule" ? STALE_BUTTON_LINE : REQUEST_GONE_LINE;
    // A button belongs to the group it was sent in, and to the kind of question it was made for; a missing, swept or expired one can't be continued.
    if (!choice || choice.chatId !== callback.chatId || (choice.kind === "treasury") !== (kind === "treasury") || choice.expiresAt <= new Date(deps.now())) {
      await answer(callback.id, gone, true);
      return null;
    }
    if (choice.status !== "pending") {
      await (kind === "rule" ? answer(callback.id, STALE_BUTTON_LINE, true) : answer(callback.id, HANDLED_LINE));
      return null;
    }
    return choice;
  }

  /** A treasury button: its message becomes "Asking about X." and the member's kept question continues for X. */
  async function pickTreasury(pick: { choiceId: string; position: number }, callback: IncomingCallback) {
    if (!deps.resume) return void (await answer(callback.id, REQUEST_GONE_LINE, true));
    const choice = await usableChoice(pick.choiceId, callback, "treasury");
    if (!choice) return;
    const treasuryId = choice.treasuryIds[pick.position];
    const group = await groupTreasuries(deps.telegram, deps.treasuries, callback.chatId);
    const treasury = group.find((t) => t.id === treasuryId);
    if (!treasury) return void (await answer(callback.id, UNLINKED_TAP_LINE, true));
    // One statement decides: two fast taps give one answer.
    const claimed = await deps.telegram.claimChoice(choice.id, new Date(deps.now()));
    if (!claimed || claimed.kind !== "treasury") return void (await answer(callback.id, HANDLED_LINE));
    await answer(callback.id);
    await edit(callback.chatId, callback.messageId, pickedTreasuryLine(treasuryLabel(treasury)));
    await deps.resume(claimed, treasury.id, callback.updateId);
  }

  /**
   * A rule button, or "Both" / "All N" (position null): the picked rule's proposal (or one per rule) follows,
   * built from the stored question as if the member had named the rule; each still needs an admin's Save. The
   * message becomes "Drafting a vote for: ..." (buttons gone). A proposal that can't be sent after the claim
   * is not retried by a second tap, so the member is told to ask again.
   */
  async function pickRules(pick: { choiceId: string; position: number | null }, callback: IncomingCallback) {
    const choice = await usableChoice(pick.choiceId, callback, "rule");
    if (!choice) return;
    const numbered = choice.rules.map((rule, index) => ({ number: index + 1, rule }));
    const chosen = pick.position === null ? (choice.action === "vote" ? numbered : []) : numbered.slice(pick.position, pick.position + 1);
    if (chosen.length === 0) return void (await answer(callback.id, STALE_BUTTON_LINE, true));
    const links = await deps.telegram.listByChat(callback.chatId);
    if (!links.some((link) => link.treasuryId === choice.treasuryId)) return void (await answer(callback.id, UNLINKED_TAP_LINE, true));
    const noKey = choice.action === "vote" ? deps.voteRefusal?.(choice.network) : null;
    if (noKey) return void (await answer(callback.id, noKey, true));
    // One statement decides: two fast taps give one set of proposals.
    const claimed = await deps.telegram.claimChoice(choice.id, new Date(deps.now()));
    if (!claimed) return void (await answer(callback.id, STALE_BUTTON_LINE, true));
    await answer(callback.id);
    const heading = await headingOf(callback.chatId, choice.treasuryId);
    const picks = chosen.map(({ number, rule }) => ({ number, text: rule.text }));
    await edit(callback.chatId, callback.messageId, headed(heading, `${ruleChoiceText(choice.action, choice.rules)}\n\n${pickedRuleLine(choice.action, picks)}`));
    try {
      for (const { number, rule } of chosen) {
        await postProposal(deps, {
          treasuryId: choice.treasuryId,
          chatId: choice.chatId,
          requestedBy: choice.askedBy ?? callback.from.id,
          action: actionFor(choice.action, rule, choice.network),
          replyToMessageId: choice.messageId,
          heading,
          requestKey: `choice:${choice.id}:${pick.position ?? number - 1}`,
        });
      }
    } catch {
      await deps.api.sendMessage(choice.chatId, ANSWER_FAILED_LINE, { replyToMessageId: choice.messageId }).catch(() => {});
    }
  }

  /** "More…": the next page of treasury buttons, on the same message. Picks nothing, so it claims nothing. */
  async function showMore(more: { choiceId: string; offset: number }, callback: IncomingCallback) {
    const choice = await usableChoice(more.choiceId, callback, "treasury");
    if (!choice) return;
    const group = await groupTreasuries(deps.telegram, deps.treasuries, callback.chatId);
    const likely = choice.treasuryIds.flatMap((id) => group.find((t) => t.id === id) ?? []);
    // Positions in the kept list are what buttons carry: a treasury the group dropped since leaves the list short.
    if (likely.length !== choice.treasuryIds.length || more.offset >= likely.length) return void (await answer(callback.id, UNLINKED_TAP_LINE, true));
    await answer(callback.id);
    await deps.api
      .editChoices(callback.chatId, callback.messageId, CHOOSE_TREASURY_LINE, choicePage(choice.id, likely.map((t) => ({ id: t.id, label: treasuryLabel(t), address: t.address, network: t.network })), more.offset))
      .catch(() => {});
  }

  return async function handleCallback(callback: IncomingCallback): Promise<void> {
    const picked = parsePickData(callback.data);
    if (picked) return pickTreasury(picked, callback);
    const more = parseMoreData(callback.data);
    if (more) return showMore(more, callback);
    const rule = parsePickRuleData(callback.data);
    if (rule) return pickRules(rule, callback);
    const all = parsePickAllData(callback.data);
    if (all) return pickRules({ choiceId: all.choiceId, position: null }, callback);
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
    await edit(action.chatId, action.messageId ?? callback.messageId, withOutcome(action.action, await headingOf(action.chatId, action.treasuryId), cancelledText(senderLabel(callback.from))));
    await answer(callback.id, CANCELLED_TAP_LINE);
  };
}

export type CallbackHandler = ReturnType<typeof createCallbackHandler>;
