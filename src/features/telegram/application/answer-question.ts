import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { treasuryLabel } from "@/features/treasury/domain/treasury-label";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { TelegramRepository } from "../data/telegram-repository";
import type { AnswerJob } from "../domain/answer-job";
import type { ChatLimiter } from "../domain/chat-limiter";
import type { ChatMemory } from "../domain/chat-memory";
import type { RuleChoice } from "@/features/agent/domain/proposed-action";

import { ADMIN_CHECK_FAILED_LINE, ANSWER_FAILED_LINE, CHOOSE_TREASURY_LINE, LOST_LINE, NOT_ADMIN_LINE, NOT_LINKED_LINE, UNLINKED_TAP_LINE, chooseChangeRuleLine, chooseVoteRuleLine, headed, treasuryHeading } from "../domain/copy";
import { ruleChoiceButtons } from "../domain/rule-choice";
import type { TelegramApi } from "../domain/telegram-api";
import { CHOICE_TTL_MS, choicePage } from "../domain/treasury-choice";
import { stepProgressText, type AnswerProgress } from "./answer-progress";
import { isTreasuryChoice, type AskThresh, type GroupAnswer, type GroupTreasury } from "./ask-thresh";
import { groupTreasuries } from "./group-treasuries";
import { postProposal } from "./post-proposal";

export type AnswerDeps = {
  api: TelegramApi;
  telegram: Pick<TelegramRepository, "listByChat" | "createAction" | "setActionMessage" | "createChoice" | "createRuleChoice" | "setChoiceMessage"> & Partial<Pick<TelegramRepository, "createActionOnce">>;
  treasuries: Pick<TreasuryRepository, "getById">;
  ask: AskThresh;
  /** The treasury whose alert was posted as a Telegram message, among the given ones; absent: a reply to an alert is read by its words only. */
  alerts?: { treasuryOfPost(chatId: number, messageId: number, treasuryIds: readonly string[]): Promise<string | null> };
  limiter: ChatLimiter;
  /** What Thresh remembers of its own conversation in each chat, passed to the agent as chat history; absent: every question stands alone. */
  memory?: ChatMemory;
  now: () => number;
  /** The "Thresh is on it…" message and typing while a question is answered; absent: only one "typing" at the start. */
  progress?: AnswerProgress;
};

/**
 * What the agent made of a question, as plain JSON (a workflow step's result): an answer, the treasuries to
 * ask the group about, or a line to say (the group no longer follows the treasury).
 */
export type Thought = { kind: "answer"; answer: GroupAnswer } | { kind: "choose"; ids: string[] } | { kind: "say"; text: string };

const toGroupTreasury = (t: WatchedTreasury): GroupTreasury => ({ id: t.id, label: treasuryLabel(t), address: t.address, network: t.network });

/**
 * Answering one admitted question, in the steps the durable workflow runs (user, 2026-12-05, Shape A):
 * begin (placeholder) → think (the agent, with progress edits) → deliver (answer, proposals or treasury
 * buttons) → finish (placeholder gone, chat released); fail sends the error line when think or deliver
 * failed. Each step reads what it needs again (the group's treasuries) and is safe to run twice; answer()
 * runs them in order in this process (the polling bot).
 */
export function createQuestionAnswerer(deps: AnswerDeps) {
  const targetOf = (job: AnswerJob) => ({ chatId: job.chatId, messageId: job.messageId });
  const reply = (job: AnswerJob, text: string) => deps.api.sendMessage(job.chatId, text, { replyToMessageId: job.messageId });
  /** Every way an answer reaches the chat marks it, so a later failure sends no error line after it (fail). */
  const delivered = async (job: AnswerJob) => {
    await deps.progress?.markDelivered(targetOf(job));
  };

  async function scopeOf(job: AnswerJob) {
    const group = await groupTreasuries(deps.telegram, deps.treasuries, job.chatId);
    const scope = job.only ? group.filter((t) => t.id === job.only) : group;
    return { group, scope };
  }

  /** Step 1: the placeholder (once), or one "typing" when there is no progress message. */
  async function begin(job: AnswerJob): Promise<void> {
    if (deps.progress) await deps.progress.start(targetOf(job));
    else await deps.api.sendTyping(job.chatId).catch(() => {});
  }

  /** The treasury whose alert the member replied to, when they replied to an alert and the group has several treasuries. */
  async function alertTreasury(chatId: number, messageId: number | undefined, scope: readonly WatchedTreasury[]): Promise<string | undefined> {
    if (messageId === undefined || scope.length < 2 || !deps.alerts) return undefined;
    return (await deps.alerts.treasuryOfPost(chatId, messageId, scope.map((t) => t.id)).catch(() => null)) ?? undefined;
  }

  /** Step 2: the agent, with "typing" and the progress edits while it works. Throws when nothing can be said. */
  async function think(job: AnswerJob): Promise<Thought> {
    const { group, scope } = await scopeOf(job);
    if (scope.length === 0) return { kind: "say", text: group.length === 0 ? NOT_LINKED_LINE : UNLINKED_TAP_LINE };
    const progress = deps.progress;
    const target = targetOf(job);
    const stopTyping = progress ? progress.typing(job.chatId) : () => {};
    try {
      // Memory that can't be read leaves the question without history rather than unanswered.
      const history = deps.memory ? await deps.memory.recall(job.chatId).catch(() => []) : undefined;
      const outcome = await deps.ask({
        text: job.text,
        treasuries: scope.map(toGroupTreasury),
        history,
        repliedTo: job.repliedTo?.text,
        repliedToTreasuryId: await alertTreasury(job.chatId, job.repliedTo?.messageId, scope),
        onStep: progress ? (step) => progress.show(target, stepProgressText(step)) : undefined,
      });
      return isTreasuryChoice(outcome) ? { kind: "choose", ids: outcome.choose } : { kind: "answer", answer: outcome };
    } finally {
      stopTyping();
    }
  }

  /**
   * A member asked for a change: only an admin may, whatever came of it (a proposal, a rule that was dropped,
   * a refusal). Fails closed: if Telegram can't say who is an admin, nothing is stored or answered.
   * Returns what the group was shown when that is an answer to remember; null for a refusal or a failed check.
   */
  async function change(job: AnswerJob, treasury: WatchedTreasury, answer: GroupAnswer, heading: string | null, requestKey?: string): Promise<string | null> {
    const sender = job.from;
    let admin = false;
    try {
      admin = sender ? await deps.api.isAdmin(job.chatId, sender.id) : false;
    } catch {
      await reply(job, ADMIN_CHECK_FAILED_LINE);
      await delivered(job);
      return null;
    }
    if (!sender || !admin) {
      await reply(job, NOT_ADMIN_LINE);
      await delivered(job);
      return null;
    }
    if (answer.actions.length === 0 && !answer.ruleChoice) {
      const shown = headed(heading, answer.text);
      await reply(job, shown);
      await delivered(job);
      return shown;
    }
    const proposals = await propose(job, treasury, sender.id, answer, heading, requestKey);
    if (!answer.ruleChoice) return proposals;
    // The buttons are the answer: the model's own words are not sent.
    const offered = await offerRules(job, treasury, sender.id, answer.ruleChoice, heading, requestKey);
    return proposals ? `${proposals}\n\n${offered}` : offered;
  }

  /**
   * Each proposal is stored, then shown with Save and Cancel; nothing changes until a tap. With a request key
   * (a workflow step's id) each proposal is stored once under "<key>:<n>", and one whose buttons an earlier
   * attempt already sent is not sent again.
   */
  async function propose(job: AnswerJob, treasury: WatchedTreasury, requestedBy: number, answer: GroupAnswer, heading: string | null, requestKey?: string): Promise<string> {
    const shown: string[] = [];
    for (const [index, action] of answer.actions.entries()) {
      shown.push(
        await postProposal(deps, {
          treasuryId: treasury.id,
          chatId: job.chatId,
          requestedBy,
          action,
          replyToMessageId: job.messageId,
          heading,
          requestKey: requestKey ? `${requestKey}:${index}` : undefined,
          onSent: () => delivered(job),
        }),
      );
    }
    if (answer.notes.length > 0) {
      const notes = headed(heading, answer.notes.join("\n"));
      shown.push(notes);
      await reply(job, notes);
      await delivered(job);
    }
    return shown.join("\n\n");
  }

  /**
   * Thresh could not tell which treasury: the question is kept, and one button per likely treasury (the most
   * likely first, a page of them with "More…" when there are many) continues it.
   */
  async function choose(job: AnswerJob, scope: readonly WatchedTreasury[], ids: readonly string[], requestKey?: string) {
    const likely = ids.flatMap((id) => scope.find((t) => t.id === id) ?? []);
    const now = deps.now();
    const replied = job.repliedTo;
    const choice = await deps.telegram.createChoice({
      chatId: job.chatId,
      askedBy: job.from?.id ?? null,
      messageId: job.messageId,
      text: job.text,
      replyTo: replied?.text !== undefined && replied.messageId !== undefined ? { text: replied.text, messageId: replied.messageId } : null,
      treasuryIds: likely.map((t) => t.id),
      expiresAt: new Date(now + CHOICE_TTL_MS),
      now: new Date(now),
      requestKey: pickerKey(requestKey),
    });
    await sendPicker(job, choice, CHOOSE_TREASURY_LINE, choicePage(choice.id, likely.map(toGroupTreasury), 0));
  }

  /** A workflow step's id names its one picker: a retried step finds the question it made, never makes a second. */
  const pickerKey = (requestKey: string | undefined) => (requestKey ? `${requestKey}:picker` : undefined);

  /** Sends the buttons once per stored question: a retry that finds the message id set sends nothing. */
  async function sendPicker(job: AnswerJob, choice: { id: string; pickerMessageId: number | null }, text: string, choices: { label: string; data: string }[]) {
    if (choice.pickerMessageId !== null) return;
    const sent = await deps.api.sendChoices(job.chatId, text, { replyToMessageId: job.messageId, choices });
    await deps.telegram.setChoiceMessage(choice.id, sent);
  }

  /**
   * More than one rule fits what the admin asked for: the choice is kept (our own rule ids and words), and
   * one button per rule (plus "Both" / "All N" for a vote) continues it. Anyone may tap; Save stays an admin's.
   * Returns the question as the group saw it.
   */
  async function offerRules(job: AnswerJob, treasury: WatchedTreasury, askedBy: number, offer: RuleChoice, heading: string | null, requestKey?: string): Promise<string> {
    const now = deps.now();
    const choice = await deps.telegram.createRuleChoice({
      chatId: job.chatId,
      askedBy,
      messageId: job.messageId,
      text: job.text,
      treasuryId: treasury.id,
      choice: offer,
      expiresAt: new Date(now + CHOICE_TTL_MS),
      now: new Date(now),
      requestKey: pickerKey(requestKey),
    });
    const question = headed(heading, offer.action === "vote" ? chooseVoteRuleLine(offer.rules.length) : chooseChangeRuleLine(offer.action));
    await sendPicker(job, choice, question, ruleChoiceButtons(choice.id, offer.action, offer.rules));
    await delivered(job);
    return question;
  }

  /**
   * Step 3: what the group sees. A plain answer replaces the placeholder (once per question: see
   * AnswerProgress.deliver); proposals and treasury buttons come after the placeholder is dismissed. An
   * answered question is remembered, as the group saw it. requestKey: see propose.
   */
  async function deliver(job: AnswerJob, thought: Thought, options: { requestKey?: string } = {}): Promise<void> {
    const progress = deps.progress;
    const target = targetOf(job);
    if (thought.kind === "say") {
      if (progress) await progress.deliver(target, thought.text, () => reply(job, thought.text));
      else await reply(job, thought.text);
      return;
    }
    const { group, scope } = await scopeOf(job);
    if (thought.kind === "choose") {
      await progress?.dismiss(target);
      await choose(job, scope, thought.ids, options.requestKey);
      return delivered(job);
    }
    const outcome = thought.answer;
    const treasury = scope.length === 1 ? scope[0] : scope.find((t) => t.id === outcome.treasuryId);
    if (!treasury) throw new Error("the answer is for a treasury outside the question");
    // A group with one treasury sees nothing added; with several, every answer names its treasury.
    const heading = group.length > 1 ? treasuryHeading(treasuryLabel(treasury)) : null;
    let shown: string | null;
    if (outcome.changeRequested || outcome.actions.length > 0) {
      // Proposals come with buttons (or a refusal): the placeholder goes first.
      await progress?.dismiss(target);
      shown = await change(job, treasury, outcome, heading, options.requestKey);
    } else {
      const text = headed(heading, outcome.text);
      shown = text;
      if (progress) await progress.deliver(target, text, () => reply(job, text));
      else await reply(job, text);
    }
    // Only an answered question is remembered. A memory that can't be written must not fail (and so resend) the answer.
    if (shown !== null) await deps.memory?.remember(job.chatId, { question: job.text, answer: shown }).catch(() => {});
  }

  /** A closing line in place of the placeholder, once; nothing if anything of the answer already reached the chat. */
  async function close(job: AnswerJob, line: string): Promise<void> {
    const send = () => reply(job, line);
    await (deps.progress ? deps.progress.deliver(targetOf(job), line, send) : send()).catch(() => {});
  }

  /** When think or deliver failed: the error line. */
  async function fail(job: AnswerJob): Promise<void> {
    await close(job, ANSWER_FAILED_LINE);
  }

  /**
   * Its run died mid-answer and the lease passed (ChatLimiter.takeLost hands each one out once): "lost track,
   * please ask again", in place of a placeholder left behind; nothing if the dead run had already answered.
   */
  async function lost(job: AnswerJob): Promise<void> {
    await close(job, LOST_LINE);
  }

  /** Step 0: this run takes the question (owner: the step's id); false when another run has it or it is over. */
  async function claim(job: AnswerJob, owner: string): Promise<boolean> {
    return deps.limiter.claim(job.chatId, job.key, owner);
  }

  /**
   * Step 4, whatever happened: no placeholder left behind (a no-op once it was cleared), the question is over,
   * and the chat's next queued question, if any, is returned: the caller answers it next.
   */
  async function finish(job: AnswerJob): Promise<AnswerJob | null> {
    await deps.progress?.dismiss(targetOf(job)).catch(() => {});
    return deps.limiter.finishAndTakeNext(job.chatId, job.key);
  }

  /**
   * All the steps in this process, in order, then the chat's queued questions one after another: the polling
   * bot's path, and the fallback when no workflow runs. Never throws.
   */
  async function answer(first: AnswerJob): Promise<void> {
    const owner = `local:${deps.now()}:${Math.random().toString(36).slice(2)}`;
    let job: AnswerJob | null = first;
    while (job) {
      const current: AnswerJob = job;
      if (!(await claim(current, owner).catch(() => false))) return;
      try {
        await begin(current);
        await deliver(current, await think(current));
      } catch {
        await fail(current);
      }
      job = await finish(current).catch(() => null);
    }
  }

  return { claim, begin, think, deliver, fail, lost, finish, answer };
}

export type QuestionAnswerer = ReturnType<typeof createQuestionAnswerer>;
