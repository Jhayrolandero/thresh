import { EXPLAIN_INSTRUCTIONS, acceptableExplanation, explainPrompt, templateExplanation } from "../domain/explain";
import type { AlertDraft } from "../domain/alert";

/** The model call: instructions and the facts in, text out. Throws when the model is offline. */
export type Narrate = (input: { instructions: string; prompt: string }) => Promise<string>;

/** The facts the model sees: the vote is stated by the card and the message, not narrated. */
function narratedFacts(draft: AlertDraft): AlertDraft {
  return draft.facts.kind === "rule_broken" || draft.facts.kind === "rule_recovered" ? { ...draft, facts: { ...draft.facts, vote: null } } : draft;
}

/**
 * The alert's explanation: the model writes it from the facts ("tools decide,
 * the model narrates"), and its text is used only when every number in it is
 * one of the facts'. Offline, failing, or straying from the facts: the plain
 * template says it instead. Never throws.
 */
export function createExplainer(narrate: Narrate | null): (draft: AlertDraft) => Promise<string> {
  return async (draft) => {
    const subject = narratedFacts(draft);
    if (narrate) {
      try {
        const text = (await narrate({ instructions: EXPLAIN_INSTRUCTIONS, prompt: explainPrompt(subject) })).trim();
        if (acceptableExplanation(text, subject.facts)) return text;
      } catch {
        // Offline or timed out: the template below.
      }
    }
    return templateExplanation(draft.facts);
  };
}
