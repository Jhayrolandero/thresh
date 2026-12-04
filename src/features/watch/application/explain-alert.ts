import { EXPLAIN_INSTRUCTIONS, acceptableExplanation, explainPrompt, templateExplanation } from "../domain/explain";
import type { AlertDraft } from "../domain/alert";

/** The model call: instructions and the facts in, text out. Throws when the model is offline. */
export type Narrate = (input: { instructions: string; prompt: string }) => Promise<string>;

/**
 * The alert's explanation: the model writes it from the facts ("tools decide,
 * the model narrates"), and its text is used only when every number in it is
 * one of the facts it was shown. Offline, failing, or straying from the facts:
 * the plain template says it instead. Never throws.
 */
export function createExplainer(narrate: Narrate | null): (draft: AlertDraft) => Promise<string> {
  return async (draft) => {
    if (narrate) {
      try {
        const text = (await narrate({ instructions: EXPLAIN_INSTRUCTIONS, prompt: explainPrompt(draft) })).trim();
        if (acceptableExplanation(text, draft.facts)) return text;
      } catch {
        // Offline or timed out: the template below.
      }
    }
    return templateExplanation(draft.facts);
  };
}
