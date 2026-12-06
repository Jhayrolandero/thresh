import type { OnboardingRun, RunOnboardingInput } from "@/features/agent/application/onboarding-agent";
import { resolveGroupTreasury, type GroupTreasuryCandidate } from "@/features/agent/application/resolve-group-treasury";
import type { ChatTurn } from "@/features/agent/domain/chat-history";
import type { OnboardStep } from "@/features/agent/domain/onboarding";
import { CHAT_EMPTY_LINE } from "@/features/agent/domain/onboarding-copy";
import { usedCoinGecko } from "@/features/agent/domain/onboarding";
import type { ProposedAction, RuleChoice } from "@/features/agent/domain/proposed-action";
import type { ToolTraceEntry } from "@/features/agent/domain/tool-trace";
import { compiledOrRejected } from "@/features/rules/application/compile-rule";
import { hasPriceLevel, needsHistory } from "@/features/rules/domain/check";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";
import { withCoinGeckoAttribution } from "@/features/treasury/domain/attribution";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** One treasury the group follows: the name is only for the model's list and the buttons; address and network are our own database's. */
export type GroupTreasury = { id: string; label: string; address: string; network: SolanaNetwork };

export type GroupQuestion = {
  text: string;
  /** The treasuries to choose from: every one the group follows, or just the one a button picked. At least one. */
  treasuries: readonly GroupTreasury[];
  /** Thresh's recent conversation in this chat (the members' questions to it and its replies, oldest first), so "anything" or "and now?" has something to follow. */
  history?: readonly ChatTurn[];
  /** The bot message the member replied to, so "and now?" has something to follow; left out of the history when it is already there. */
  repliedTo?: string;
  /** The treasury of the alert the member replied to (looked up, so exact): it settles which treasury, no model call. */
  repliedToTreasuryId?: string;
  /** Called as the agent starts and finishes each tool call, for a progress message. */
  onStep?: (step: OnboardStep) => void;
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
  /**
   * More than one rule fits what the member asked for (choose_rule): the group is shown one button per rule.
   * With it, `text` is not sent either: the buttons are the answer.
   */
  ruleChoice?: RuleChoice;
  /**
   * The tools offered at each model step and what each call did (names, statuses, refusal text): kept in the
   * workflow step's output so a failed answer can be diagnosed afterwards. Never shown to the group.
   */
  trace?: ToolTraceEntry[];
  /** The treasury this answer is about (one of the question's). Absent: the question's only treasury. */
  treasuryId?: string;
};

/** Thresh could not tell which treasury the message means: ask the group, one button per treasury, the most likely first. */
export type TreasuryChoice = { choose: string[] };

export const isTreasuryChoice = (outcome: GroupAnswer | TreasuryChoice): outcome is TreasuryChoice => "choose" in outcome;

/** Answers one question for a group, or says which treasuries to ask about. Throws when nothing can be said. */
export type AskThresh = (question: GroupQuestion, signal?: AbortSignal) => Promise<GroupAnswer | TreasuryChoice>;

type RunThresh = (input: RunOnboardingInput) => Promise<OnboardingRun>;

/** The coins a treasury holds, for checking a proposed rule; null when they can't be read (then the rule is not held to them, as on the web). */
export type TreasurySnapshot = (treasury: Pick<GroupTreasury, "address" | "network">, options: { needsHistory: boolean }) => Promise<RuleSnapshot>;
export type HeldCoins = (treasury: Pick<GroupTreasury, "address" | "network">) => Promise<ReadonlySet<string> | null>;

/** Which of the listed treasuries a message is about (zero-based, most likely first); see resolveGroupTreasury. */
export type ResolveTreasury = (input: { text: string; repliedTo?: string; history?: readonly ChatTurn[]; treasuries: readonly GroupTreasuryCandidate[]; signal?: AbortSignal }) => Promise<number[]>;

/** Reading each treasury's coins for the model's list must not hold up the answer. */
const COINS_TIMEOUT_MS = 4_000;

/**
 * The same Thresh agent and tools as the web chat, scoped to one treasury of the
 * group, and allowed to propose changes (never to make them). With several
 * treasuries in the question, a first model call picks the treasury (see
 * resolveGroupTreasury); one clear pick is answered, anything else comes back
 * as a TreasuryChoice. What is sent is the answer's text, plus the CoinGecko
 * credit when a CoinGecko reading was part of this run (decided from the steps
 * that ran, never from what the model wrote).
 */
export function createAskThresh(deps: {
  run: RunThresh;
  runInput: Pick<RunOnboardingInput, "deps" | "model">;
  heldCoins?: HeldCoins;
  /** The treasury as the watch tick reads it, for a proposed price-level rule (refused when already broken on it); without it such a rule is not added. */
  snapshot?: TreasurySnapshot;
  /** Defaults to the model in runInput. */
  resolve?: ResolveTreasury;
}): AskThresh {
  const resolve: ResolveTreasury = deps.resolve ?? ((input) => resolveGroupTreasury({ ...input, model: deps.runInput.model(), abortSignal: input.signal }));

  /** The treasury the question is about, or the treasuries to ask the group about (most likely first). */
  async function pick(question: GroupQuestion, history: readonly ChatTurn[], signal?: AbortSignal): Promise<GroupTreasury | GroupTreasury[]> {
    const { treasuries } = question;
    if (treasuries.length === 1) return treasuries[0];
    const replied = treasuries.find((t) => t.id === question.repliedToTreasuryId);
    if (replied) return replied;
    const candidates = await Promise.all(treasuries.map((t) => candidateOf(t, deps.heldCoins)));
    let positions: number[] = [];
    try {
      positions = await resolve({ text: question.text, repliedTo: question.repliedTo, history, treasuries: candidates, signal });
    } catch {
      // The model is gone: ask the group rather than guess.
    }
    if (positions.length === 1) return treasuries[positions[0]];
    const likely = positions.length > 0 ? positions : treasuries.map((_, i) => i);
    return likely.map((i) => treasuries[i]);
  }

  return async (question, signal) => {
    const remembered = question.history ?? [];
    const replied = question.repliedTo;
    const history: ChatTurn[] = [...remembered, ...(replied && !remembered.some((turn) => turn.role === "assistant" && turn.text === replied) ? [{ role: "assistant" as const, text: replied }] : [])];
    const picked = await pick(question, history, signal);
    if (Array.isArray(picked)) return { choose: picked.map((t) => t.id) };
    const treasury = { address: picked.address, network: picked.network };
    const run = await deps.run({
      ...deps.runInput,
      text: question.text,
      history,
      treasury,
      propose: true,
      onStep: question.onStep,
      abortSignal: signal,
    });
    const answer = run.result?.summary ?? run.undecidedLine ?? run.reply ?? CHAT_EMPTY_LINE;
    const credit = usedCoinGecko(run.steps);
    const treasuryId = picked.id;
    const proposed = run.actions ?? [];
    const ruleChoice = run.ruleChoice;
    const changeRequested = run.changeRequested === true || proposed.length > 0 || ruleChoice !== undefined;
    const choice = { ...(ruleChoice ? { ruleChoice } : {}), ...(run.trace && run.trace.length > 0 ? { trace: run.trace } : {}) };
    if (proposed.length === 0) return { text: credit ? withCoinGeckoAttribution(answer) : answer, actions: [], notes: [], changeRequested, treasuryId, ...choice };
    const { actions, notes } = await heldOnly(proposed, treasury, deps);
    const unused = run.ruleProposals.flatMap((p) => (p.status === "compiled" ? [] : [notAdded(p.text, p.reason)]));
    // Every proposal was dropped: say why, in the checker's words (next to the buttons, when there are some).
    if (actions.length === 0) return ruleChoice ? { text: answer, actions: [], notes: [...unused, ...notes], changeRequested, treasuryId, ...choice } : { text: [...unused, ...notes].join("\n") || answer, actions: [], notes: [], changeRequested, treasuryId, ...choice };
    return { text: answer, actions, notes: [...unused, ...notes], changeRequested, treasuryId, ...choice };
  };
}

/** A proposed rule must name coins the treasury holds, like the web's Rules tab; the rest pass through. */
async function heldOnly(actions: ProposedAction[], treasury: Pick<GroupTreasury, "address" | "network">, deps: { heldCoins?: HeldCoins; snapshot?: TreasurySnapshot }) {
  const needsCoins = actions.some((a) => a.kind === "add_rule");
  const held = needsCoins && deps.heldCoins ? await deps.heldCoins(treasury).catch(() => null) : null;
  // Read only for a price-level rule; unreadable (or not wired) counts as unknown: such a rule is refused with the reason.
  const levels = actions.flatMap((a) => (a.kind === "add_rule" && hasPriceLevel(a.check) ? [a.check] : []));
  const snapshot = levels.length > 0 && deps.snapshot ? await deps.snapshot(treasury, { needsHistory: levels.some(needsHistory) }).catch(() => null) : null;
  const kept: ProposedAction[] = [];
  const notes: string[] = [];
  for (const action of actions) {
    if (action.kind !== "add_rule") {
      kept.push(action);
      continue;
    }
    const checked = compiledOrRejected(action.text, action.check, { sourceText: null, heldCoins: held, snapshot, tradeIgnored: action.note !== null });
    if (checked.status === "compiled") kept.push(action);
    else notes.push(notAdded(action.text, checked.reason));
  }
  return { actions: kept, notes };
}

/** A rule that could not be used, with the reason (written by the checker, not the model). */
const notAdded = (text: string, reason: string) => `Not added: "${text}". ${reason}`;

/**
 * The treasury as the model's list shows it, with every coin it holds; or marked unknown (null) when the coins
 * can't be read in time, can't be read at all (devnet has no holdings), or are not wired: then the model may
 * not settle which treasury by a coin.
 */
async function candidateOf(treasury: GroupTreasury, heldCoins: HeldCoins | undefined): Promise<GroupTreasuryCandidate> {
  const base = { name: treasury.label, address: treasury.address, network: treasury.network, coins: null };
  if (!heldCoins || treasury.network !== "mainnet") return base;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), COINS_TIMEOUT_MS);
  });
  const coins = await Promise.race([heldCoins(treasury).catch(() => null), timeout]).finally(() => clearTimeout(timer));
  return coins ? { ...base, coins: [...coins] } : base;
}
