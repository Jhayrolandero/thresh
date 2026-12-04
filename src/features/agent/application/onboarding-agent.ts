import { isStepCount, streamText, type LanguageModel } from "ai";

import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";
import { UNDECIDED_LINES, summarizeResult } from "../domain/onboarding-copy";
import { ONBOARDING_INSTRUCTIONS } from "./onboarding-prompt";
import { createOnboardingSession, type OnboardingDeps, type OnboardingSession } from "./onboarding-session";
import { createOnboardingTools } from "./onboarding-tools";

/** Past this the model counts as offline and the checks answer alone (brief: ~20s). */
export const ONBOARDING_TIMEOUT_MS = 20_000;
/** The checks' own deadline once the model is done (or gone). */
export const ONBOARDING_CHECKS_TIMEOUT_MS = 10_000;
/** Ceiling for the whole run, model and checks together: the request always ends by then. */
export const ONBOARDING_TOTAL_TIMEOUT_MS = 25_000;
/** extract, inspect x2 (mainnet, devnet), activity + holdings, answer, with room to spare. */
export const ONBOARDING_MAX_STEPS = 8;
const MAX_SUMMARY_CHARS = 280;

export type RunOnboardingInput = {
  text: string;
  deps: OnboardingDeps;
  /** Resolved lazily, so a missing provider config also counts as "offline". */
  model: () => LanguageModel;
  onStep?: (step: OnboardStep) => void;
  timeoutMs?: number;
  checksTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxSteps?: number;
  /** The caller going away (e.g. the request's signal): stops the model, the tools and their network calls. */
  abortSignal?: AbortSignal;
};

export type OnboardingRun = OnboardOutcome & {
  steps: OnboardStep[];
  /** Model calls (LLM round trips) when the model answered; the eval keeps this at 3 or fewer. */
  modelCalls?: number;
};

/**
 * The onboarding agent: the model picks tools and writes one line; the kind
 * comes from tool results only. If the model fails, stalls past its timeout
 * or stops early, the deterministic checks finish the job within their own
 * deadline. The whole run ends by the total ceiling, and every network call
 * still in flight then is cancelled: it never hangs and never guesses.
 */
export async function runOnboarding(input: RunOnboardingInput): Promise<OnboardingRun> {
  const startedAt = Date.now();
  const totalMs = input.totalTimeoutMs ?? ONBOARDING_TOTAL_TIMEOUT_MS;
  const run = new AbortController();
  const stop = () => run.abort();
  const unlink = linkAbort(input.abortSignal, stop);
  const totalTimer = setTimeout(stop, totalMs);

  try {
    const session = createOnboardingSession(input.text, input.deps, input.onStep, run.signal);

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
    const steps = session.steps();
    const classification = session.classify();
    if (!classification) return { result: null, agent, undecidedLine: UNDECIDED_LINES[session.undecidedReason()], steps, modelCalls };

    // If the checks had to add evidence, the model answered without it: its line is not trusted.
    const checksAddedEvidence = steps.some((step) => step.by === "checks");
    const summary = (!offline && !checksAddedEvidence && modelLine) || summarizeResult(classification);
    return { result: { ...classification, summary }, agent, steps, modelCalls };
  } finally {
    clearTimeout(totalTimer);
    unlink();
    // Anything still in flight (a straggling fetch, a retry wait) is cancelled.
    stop();
  }
}

/** The tools for the one "check" turn: the model calls them together, in parallel, for a candidate. */
const CHECK_TOOLS = ["inspect_solana_account", "squads_activity", "get_holdings"] as const;

async function askModel(
  input: RunOnboardingInput,
  session: OnboardingSession,
  signal: AbortSignal,
): Promise<{ line: string | null; calls: number }> {
  const result = streamText({
    model: input.model(),
    instructions: ONBOARDING_INSTRUCTIONS,
    // The user's text goes here only, never into the instructions.
    messages: [{ role: "user", content: input.text }],
    tools: createOnboardingTools(session),
    stopWhen: isStepCount(input.maxSteps ?? ONBOARDING_MAX_STEPS),
    // Turn 1 finds the candidates; turn 2 must check one (all three tools at once); turn 3 answers.
    prepareStep: ({ stepNumber }) => {
      if (stepNumber === 0) return { toolChoice: { type: "tool", toolName: "extract_candidates" } };
      if (stepNumber === 1 && session.candidates.length > 0) return { toolChoice: "required", activeTools: [...CHECK_TOOLS] };
      return undefined;
    },
    timeout: { totalMs: input.timeoutMs ?? ONBOARDING_TIMEOUT_MS },
    // A dead proxy should fall back in seconds, not after retries.
    maxRetries: 0,
    abortSignal: signal,
  });

  for await (const part of result.stream) {
    if (part.type === "error") throw part.error;
    if (part.type === "abort") throw new Error("model call aborted");
  }
  return { line: oneLine(await result.text), calls: (await result.steps).length };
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

/** The first non-empty line, without markdown emphasis, capped. Null when the model wrote nothing. */
export function oneLine(text: string): string | null {
  const line = text
    .split("\n")
    .map((l) => l.replace(/[*_`#>]/g, "").trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  return line.length > MAX_SUMMARY_CHARS ? `${line.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…` : line;
}
