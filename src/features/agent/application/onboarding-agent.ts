import { isStepCount, streamText, type LanguageModel } from "ai";

import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";
import { KIND_LINES } from "../domain/onboarding-copy";
import { ONBOARDING_INSTRUCTIONS } from "./onboarding-prompt";
import { createOnboardingSession, type OnboardingDeps, type OnboardingSession } from "./onboarding-session";
import { createOnboardingTools } from "./onboarding-tools";

/** Past this the model counts as offline and the checks answer alone (brief: ~20s). */
export const ONBOARDING_TIMEOUT_MS = 20_000;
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
  maxSteps?: number;
  abortSignal?: AbortSignal;
};

export type OnboardingRun = OnboardOutcome & { steps: OnboardStep[] };

/**
 * The onboarding agent: the model picks tools and writes one line; the kind
 * comes from tool results only. If the model fails, stalls past the timeout
 * or stops early, the deterministic checks finish the job, so this never
 * hangs on the model and never guesses.
 */
export async function runOnboarding(input: RunOnboardingInput): Promise<OnboardingRun> {
  const session = createOnboardingSession(input.text, input.deps, input.onStep);

  let modelLine: string | null = null;
  let offline = false;
  try {
    modelLine = await askModel(input, session);
  } catch {
    // Provider down, misconfigured, timed out or aborted: the checks take over.
    offline = true;
  }
  await session.runChecks({ details: offline });

  const classification = session.classify();
  const result = classification
    ? { ...classification, summary: (!offline && modelLine) || KIND_LINES[classification.kind] }
    : null;
  return { result, agent: offline ? "offline" : "answered", steps: session.steps() };
}

async function askModel(input: RunOnboardingInput, session: OnboardingSession): Promise<string | null> {
  const result = streamText({
    model: input.model(),
    instructions: ONBOARDING_INSTRUCTIONS,
    // The user's text goes here only, never into the instructions.
    messages: [{ role: "user", content: input.text }],
    tools: createOnboardingTools(session),
    stopWhen: isStepCount(input.maxSteps ?? ONBOARDING_MAX_STEPS),
    prepareStep: ({ stepNumber }) =>
      stepNumber === 0 ? { toolChoice: { type: "tool", toolName: "extract_candidates" } } : undefined,
    timeout: { totalMs: input.timeoutMs ?? ONBOARDING_TIMEOUT_MS },
    // A dead proxy should fall back in seconds, not after retries.
    maxRetries: 0,
    abortSignal: input.abortSignal,
  });

  for await (const part of result.stream) {
    if (part.type === "error") throw part.error;
    if (part.type === "abort") throw new Error("model call aborted");
  }
  return oneLine(await result.text);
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
