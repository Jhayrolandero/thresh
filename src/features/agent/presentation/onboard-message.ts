import type { UIMessage } from "ai";

import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";

/** Data parts the onboarding stream carries: one "step" per tool call (same id = update), one "outcome" at the end. */
export type OnboardDataParts = {
  step: OnboardStep;
  outcome: OnboardOutcome;
};

export type OnboardUIMessage = UIMessage<never, OnboardDataParts>;

export const ONBOARD_API_PATH = "/api/onboard";
/** Longer pastes are refused: nobody needs more to name one treasury. */
export const MAX_ONBOARD_TEXT = 2000;
