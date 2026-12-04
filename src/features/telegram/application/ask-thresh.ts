import type { OnboardingRun, RunOnboardingInput } from "@/features/agent/application/onboarding-agent";
import type { ChatTurn } from "@/features/agent/domain/chat-history";
import { CHAT_EMPTY_LINE } from "@/features/agent/domain/onboarding-copy";
import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { compiledOrRejected } from "@/features/rules/application/compile-rule";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

export type GroupQuestion = {
  text: string;
  /** Our own database's address and network for the group's treasury. */
  treasury: { address: string; network: SolanaNetwork };
  /** The bot message the member replied to, so "and now?" has something to follow. */
  repliedTo?: string;
};

/**
 * What Thresh says to a group: the plain text to send, and any changes it
 * proposes (each needs an admin's Save before anything changes). With
 * proposals, `text` is the model's words and is not sent: the group sees the
 * proposals themselves, and `notes` (rules it could not use, and why).
 */
export type GroupAnswer = {
  text: string;
  actions: ProposedAction[];
  notes: string[];
  /**
   * The member asked for a change: Thresh proposed one, or tried to (a rule it could not use, a rule that
   * was dropped). Only an admin may ask, so the message handler checks that whenever this is set,
   * whatever is sent back.
   */
  changeRequested: boolean;
};

/** Answers one question for a group. Throws when nothing can be said. */
export type AskThresh = (question: GroupQuestion, signal?: AbortSignal) => Promise<GroupAnswer>;

type RunThresh = (input: RunOnboardingInput) => Promise<OnboardingRun>;

/** The coins a treasury holds, for checking a proposed rule; null when they can't be read (then the rule is not held to them, as on the web). */
export type HeldCoins = (treasury: GroupQuestion["treasury"]) => Promise<ReadonlySet<string> | null>;

/**
 * The same Thresh agent and tools as the web chat, scoped to the group's
 * treasury, and allowed to propose changes (never to make them). What is sent
 * is the answer's text, plus the CoinGecko credit when a CoinGecko reading was
 * part of this run (decided from the steps that ran, never from what the model wrote).
 */
export function createAskThresh(deps: { run: RunThresh; runInput: Pick<RunOnboardingInput, "deps" | "model">; heldCoins?: HeldCoins }): AskThresh {
  return async (question, signal) => {
    const history: ChatTurn[] = question.repliedTo ? [{ role: "assistant", text: question.repliedTo }] : [];
    const run = await deps.run({
      ...deps.runInput,
      text: question.text,
      history,
      treasury: question.treasury,
      propose: true,
      abortSignal: signal,
    });
    const answer = run.result?.summary ?? run.undecidedLine ?? run.reply ?? CHAT_EMPTY_LINE;
    const usedCoinGecko = run.steps.some((step) => step.dataSource === "coingecko" && step.status === "done");
    const proposed = run.actions ?? [];
    const changeRequested = run.changeRequested === true || proposed.length > 0;
    if (proposed.length === 0) return { text: usedCoinGecko ? `${answer}\n\n${COINGECKO_ATTRIBUTION}` : answer, actions: [], notes: [], changeRequested };
    const { actions, notes } = await heldOnly(proposed, question.treasury, deps.heldCoins);
    const unused = run.ruleProposals.flatMap((p) => (p.status === "compiled" ? [] : [notAdded(p.text, p.reason)]));
    // Every proposal was dropped: say why, in the checker's words.
    if (actions.length === 0) return { text: [...unused, ...notes].join("\n") || answer, actions: [], notes: [], changeRequested };
    return { text: answer, actions, notes: [...unused, ...notes], changeRequested };
  };
}

/** A proposed rule must name coins the treasury holds, like the web's Rules tab; the rest pass through. */
async function heldOnly(actions: ProposedAction[], treasury: GroupQuestion["treasury"], heldCoins: HeldCoins | undefined) {
  const needsCoins = actions.some((a) => a.kind === "add_rule");
  const held = needsCoins && heldCoins ? await heldCoins(treasury).catch(() => null) : null;
  const kept: ProposedAction[] = [];
  const notes: string[] = [];
  for (const action of actions) {
    if (action.kind !== "add_rule") {
      kept.push(action);
      continue;
    }
    const checked = compiledOrRejected(action.text, action.check, { sourceText: null, heldCoins: held, tradeIgnored: action.note !== null });
    if (checked.status === "compiled") kept.push(action);
    else notes.push(notAdded(action.text, checked.reason));
  }
  return { actions: kept, notes };
}

/** A rule that could not be used, with the reason (written by the checker, not the model). */
const notAdded = (text: string, reason: string) => `Not added: "${text}". ${reason}`;
