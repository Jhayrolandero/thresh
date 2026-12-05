import { hasToolCall, isStepCount, streamText, type LanguageModel } from "ai";

import type { CompileResult } from "@/features/rules/application/compile-rule";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { ChatTurn } from "../domain/chat-history";
import type { ProposedAction } from "../domain/proposed-action";
import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";
import { CHAT_EMPTY_LINE, CHAT_OFFLINE_LINE, PINNED_KINDS, UNDECIDED_LINES, summarizeResult } from "../domain/onboarding-copy";
import { asksForOwnSquads, squadsReply, type SquadsOutcome } from "../domain/member-squads";
import { groupInstructions, onboardingInstructions, type GroupScope, type PromptMode } from "./onboarding-prompt";
import { createOnboardingSession, type ChatRename, type ChatVote, type OnboardingDeps, type OnboardingSession } from "./onboarding-session";
import { createOnboardingTools } from "./onboarding-tools";

/** Past this the model counts as offline and the checks answer alone (brief: ~20s). */
export const ONBOARDING_TIMEOUT_MS = 20_000;
/** The checks' own deadline once the model is done (or gone). */
export const ONBOARDING_CHECKS_TIMEOUT_MS = 10_000;
/** Ceiling for the whole run, model and checks together: the request always ends by then. */
export const ONBOARDING_TOTAL_TIMEOUT_MS = 25_000;
/** extract, inspect x2 (mainnet, devnet), activity + holdings, answer, with room to spare. */
export const ONBOARDING_MAX_STEPS = 8;
/** A plain-text answer is a few sentences; this only guards against a runaway model. */
const MAX_ANSWER_CHARS = 900;

export type RunOnboardingInput = {
  /** The newest user message. */
  text: string;
  /** Earlier messages, oldest first: user and assistant text only (see sanitizeChat). */
  history?: readonly ChatTurn[];
  deps: OnboardingDeps;
  /**
   * Set for a group chat about one treasury (Telegram): the tools may check
   * this address and no other, and the answer comes from the model alone. The
   * message's own addresses are not looked at.
   */
  treasury?: GroupScope;
  /**
   * In a group chat (treasury set): members who are admins may ask for changes.
   * The tools that change things only record a proposal (see OnboardingRun.actions);
   * nothing is saved, renamed or drafted by the model. Off: the group chat answers questions only.
   */
  propose?: boolean;
  /** Resolved lazily, so a missing provider config also counts as "offline". */
  model: () => LanguageModel;
  onStep?: (step: OnboardStep) => void;
  /**
   * The answer as the model writes it, one call per piece. `step` is the model
   * call it belongs to, so a new number starts a new text. The forced tool
   * calls of an address turn write no answer and call nothing here.
   */
  onText?: (step: number, delta: string) => void;
  timeoutMs?: number;
  checksTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxSteps?: number;
  /**
   * The network a Squad card was picked on. The latest message's addresses are checked there only
   * (never the other network), so onboarding starts on the picked card's network.
   */
  network?: SolanaNetwork;
  /** The caller going away (e.g. the request's signal): stops the model, the tools and their network calls. */
  abortSignal?: AbortSignal;
};

export type OnboardingRun = OnboardOutcome & {
  steps: OnboardStep[];
  /** Rules the member wrote in this message, as compile_rule turned them into checks (or why not). */
  ruleProposals: CompileResult[];
  /** Squads votes drafted (or found open) this turn, for their cards. */
  votes?: ChatVote[];
  /** Treasuries renamed this turn (rename_treasury), so the page can refresh its sidebar and header. */
  renamed?: ChatRename[];
  /** Changes proposed in a group chat (propose on): to be confirmed before anything is changed. */
  actions?: ProposedAction[];
  /** A group chat's member asked for a change (a change tool was called), even if no proposal came of it: the caller still checks they are an admin. */
  changeRequested?: boolean;
  /** Model calls (LLM round trips) when the model answered; the eval keeps this at 3 or fewer. */
  modelCalls?: number;
  /** What find_my_squads found this turn (or that nobody is logged in), for the cards. */
  squads?: SquadsOutcome;
  /** For a wallet result: the multisig its Squads activity traced it to as a vault (a claim, checked again before it is saved). */
  vaultLink?: string;
};

/**
 * One chat turn with Thresh: the model picks tools and writes the answer; the
 * kind comes from tool results only. A message with an address runs the
 * forced find, check, answer flow; a plain question runs one model call with
 * no tools and no rows (a reply with no tool call is the normal path, not
 * "offline"). If the model fails, stalls past its timeout or stops early, the
 * deterministic checks finish an address turn within their own deadline. The
 * whole run ends by the total ceiling, and every network call still in flight
 * then is cancelled: it never hangs and never guesses.
 */
export async function runOnboarding(input: RunOnboardingInput): Promise<OnboardingRun> {
  const startedAt = Date.now();
  const totalMs = input.totalTimeoutMs ?? ONBOARDING_TOTAL_TIMEOUT_MS;
  const run = new AbortController();
  const stop = () => run.abort();
  const unlink = linkAbort(input.abortSignal, stop);
  const totalTimer = setTimeout(stop, totalMs);

  try {
    const earlier = (input.history ?? []).flatMap((turn) => (turn.role === "user" ? [turn.text] : []));
    // A group chat never reads addresses from the message; its words only ground a rule's numbers.
    const texts = input.treasury ? { latest: "", earlier: [input.treasury.address], groundedIn: input.text } : { latest: input.text, earlier };
    const proposing = input.treasury && input.propose ? input.treasury : undefined;
    const session = createOnboardingSession(texts, depsFor(input, proposing !== undefined), input.onStep, run.signal, proposing, {
      callerSignal: input.abortSignal,
      network: input.network,
    });

    let modelLine: string | null = null;
    let modelCalls: number | undefined;
    let offline = false;
    try {
      ({ line: modelLine, calls: modelCalls } = await askModel(input, session, run.signal));
    } catch {
      // Provider down, misconfigured, timed out or aborted: the checks take over.
      offline = true;
    }

    const checksMs = Math.min(input.checksTimeoutMs ?? ONBOARDING_CHECKS_TIMEOUT_MS, totalMs - (Date.now() - startedAt));
    const checksTimer = setTimeout(stop, Math.max(0, checksMs));
    try {
      await session.runChecks({ details: offline });
    } finally {
      clearTimeout(checksTimer);
    }

    const agent = offline ? "offline" : "answered";
    // The model is gone but the user asked for their own Squads: the checks look them up anyway.
    if (offline && session.canFindSquads && !input.treasury && asksForOwnSquads(input.text)) session.findMySquads("checks");
    // The Squads search runs on its own deadline (the public RPC is slow), not the run's.
    const squads = await session.squadsOutcome();
    const steps = session.steps();
    const ruleProposals = session.proposals();
    const votes = session.votes();
    const renamed = session.renamed();
    const actions = session.actions();
    const changeRequested = session.changeRequested();
    if (squads) {
      // The answer is decided by what the search found, never by the model's wording.
      return { result: null, agent, reply: squadsReply(squads), squads, steps, modelCalls, ruleProposals, votes, renamed, actions, changeRequested };
    }
    if (session.candidates.length === 0 && steps.length === 0) {
      // A plain question: no tool ran, so there is no kind, only the answer.
      return { result: null, agent, reply: offline ? CHAT_OFFLINE_LINE : (modelLine ?? CHAT_EMPTY_LINE), steps, modelCalls, ruleProposals, votes, renamed, actions, changeRequested };
    }
    const classification = session.classify();
    if (!classification) return { result: null, agent, undecidedLine: UNDECIDED_LINES[session.undecidedReason()], steps, modelCalls, ruleProposals, votes, renamed, actions, changeRequested };

    // If the checks had to add evidence, the model answered without it: its line is not trusted.
    // Kinds with a decided sentence (nothing here, Thresh's own wallet) never use the model's wording.
    const checksAddedEvidence = steps.some((step) => step.by === "checks");
    const summary = (!offline && !checksAddedEvidence && !PINNED_KINDS.has(classification.kind) && modelLine) || summarizeResult(classification);
    const vaultLink = classification.kind === "wallet" && classification.address ? session.vaultLinkOf(classification.address) : null;
    return { result: { ...classification, summary }, agent, steps, modelCalls, ruleProposals, votes, renamed, actions, changeRequested, ...(vaultLink ? { vaultLink } : {}) };
  } finally {
    clearTimeout(totalTimer);
    unlink();
    // Anything still in flight (a straggling fetch, a retry wait) is cancelled.
    stop();
  }
}

/**
 * The deps the session sees. A group chat never gets the app's executors:
 * rename is gone, and the vote tools keep only the read (list_rules). In a
 * proposing group the draft is replaced by one that cannot run, so a bug in the
 * tools could not draft a vote or rename anything before an admin taps Save.
 */
function depsFor(input: RunOnboardingInput, proposing: boolean): OnboardingDeps {
  if (!input.treasury) return input.deps;
  const listRules = input.deps.votes?.listRules;
  const votes = proposing && listRules ? { listRules, draft: () => Promise.reject(new Error("a group chat only proposes votes")) } : undefined;
  // A group chat has no logged-in wallet and no "my Squads".
  return { ...input.deps, votes, rename: undefined, squads: undefined, wallet: null };
}

/** The tools for the one "check" turn: the model calls them together, in parallel, for a candidate. */
const CHECK_TOOLS = ["inspect_solana_account", "squads_activity", "get_holdings"] as const;
/** Compiles a rule the member wrote; called in the same turn as the checks. */
const RULE_TOOL = "compile_rule";
/** Names a watched treasury the user asked to rename. */
const RENAME_TOOL = "rename_treasury";
/** A follow-up's vote tools: list the rules, then (only if asked) draft one vote. */
const LIST_RULES_TOOL = "list_rules";
const DRAFT_VOTE_TOOL = "draft_vote";
/** A group chat's other proposal tool: pause, resume or delete a rule list_rules returned. */
const CHANGE_RULE_TOOL = "change_rule";
/** The logged-in wallet's Squads: the page shows the result, so the model stops after calling it. */
const FIND_SQUADS_TOOL = "find_my_squads";
/** Model calls spent finding and checking an address before the answer. */
const FORCED_STEPS = 2;

async function askModel(
  input: RunOnboardingInput,
  session: OnboardingSession,
  signal: AbortSignal,
): Promise<{ line: string | null; calls: number }> {
  // An address in the latest message: find, check, then answer. Otherwise the
  // model answers at once; it gets tools only if the user wrote an address earlier.
  const forced = session.candidates.length > 0 ? FORCED_STEPS : 0;
  const listTools: (typeof LIST_RULES_TOOL)[] = session.canDraftVotes ? [LIST_RULES_TOOL] : [];
  const renameTools: (typeof RENAME_TOOL)[] = session.canRename ? [RENAME_TOOL] : [];
  const compileTools: (typeof RULE_TOOL)[] = session.proposing ? [RULE_TOOL] : [];
  const changeTools: (typeof CHANGE_RULE_TOOL)[] = session.proposing ? [CHANGE_RULE_TOOL] : [];
  const squadsTools: (typeof FIND_SQUADS_TOOL)[] = session.canFindSquads ? [FIND_SQUADS_TOOL] : [];
  const mode: PromptMode = forced > 0 ? "address" : session.hasAddresses ? "follow_up" : "chat";
  const result = streamText({
    model: input.model(),
    instructions: input.treasury
      ? groupInstructions(input.treasury, { propose: input.propose })
      : onboardingInstructions(mode, { votes: session.canDraftVotes, rename: session.canRename, squads: session.canFindSquads }),
    // The user's text goes here only, never into the instructions.
    messages: [...(input.history ?? []).map((turn) => ({ role: turn.role, content: turn.text })), { role: "user" as const, content: input.text }],
    // No address anywhere: the only active tool is find_my_squads (when wired); see prepareStep.
    tools: session.hasAddresses || session.canFindSquads ? createOnboardingTools(session) : undefined,
    stopWhen: [isStepCount(input.maxSteps ?? ONBOARDING_MAX_STEPS), hasToolCall(FIND_SQUADS_TOOL)],
    prepareStep: ({ stepNumber }) => {
      if (forced > 0) {
        // Turn 1 finds the candidates; turn 2 must check one (all three tools at once); turn 3 answers.
        if (stepNumber === 0) return { toolChoice: { type: "tool", toolName: "extract_candidates" } };
        if (stepNumber === 1) return { toolChoice: "required", activeTools: [...CHECK_TOOLS, RULE_TOOL, ...renameTools] };
        return undefined;
      }
      if (!session.hasAddresses) return { activeTools: squadsTools };
      // A follow-up about an address from earlier: one optional round of checks (or its rules), then the
      // answer; after list_rules, one optional draft_vote before the answer.
      // A proposing group chat may also compile a rule in its first call, and act on a listed rule in its second.
      if (stepNumber === 0) return { activeTools: [...CHECK_TOOLS, ...listTools, ...renameTools, ...compileTools, ...squadsTools] };
      if (stepNumber === 1 && session.hasListedRules()) return { activeTools: [DRAFT_VOTE_TOOL, ...changeTools] };
      return { toolChoice: "none" };
    },
    timeout: { totalMs: input.timeoutMs ?? ONBOARDING_TIMEOUT_MS },
    // A dead proxy should fall back in seconds, not after retries.
    maxRetries: 0,
    abortSignal: signal,
  });

  let step = -1;
  for await (const part of result.stream) {
    if (part.type === "error") throw part.error;
    if (part.type === "abort") throw new Error("model call aborted");
    if (part.type === "start-step") step += 1;
    if (part.type === "text-delta" && step >= forced) input.onText?.(step, part.text);
  }
  return { line: cleanAnswer(await result.text), calls: (await result.steps).length };
}

/** Calls stop when the caller's signal aborts (now or later); returns the unlink. */
function linkAbort(signal: AbortSignal | undefined, stop: () => void): () => void {
  if (!signal) return () => {};
  if (signal.aborted) {
    stop();
    return () => {};
  }
  signal.addEventListener("abort", stop, { once: true });
  return () => signal.removeEventListener("abort", stop);
}

/** The answer as plain text: no markdown marks, tidy blank lines, capped. Null when the model wrote nothing. */
export function cleanAnswer(text: string): string | null {
  const clean = text
    .replace(/[*`]/g, "")
    .replace(/^[#> \t]+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!clean) return null;
  return clean.length > MAX_ANSWER_CHARS ? `${clean.slice(0, MAX_ANSWER_CHARS - 1).trimEnd()}…` : clean;
}
