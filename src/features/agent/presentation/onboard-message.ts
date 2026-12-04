import type { UIMessage } from "ai";

import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";

/**
 * What a turn streams: a "step" data part per tool call (same id = update),
 * the answer as text parts (one per model call; the last is the answer), and
 * one "outcome" at the end.
 */
export type OnboardDataParts = {
  step: OnboardStep;
  outcome: OnboardOutcome;
};

export type OnboardUIMessage = UIMessage<never, OnboardDataParts>;

export const ONBOARD_API_PATH = "/api/onboard";
