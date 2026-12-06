import { hasPriceLevel, type Check, type MetricOp, type OnBreak, type Term } from "./check";
import { FAMILIES, PAYMENT_OUT, SIGNALS, formatReading, type Family } from "./signals";

const OP_WORDS: Record<MetricOp, string> = {
  "<": "stays below",
  "<=": "stays at or below",
  ">": "stays above",
  ">=": "stays at or above",
};

function describeTerm(term: Term): string {
  if (term.type === "metric") {
    const spec = SIGNALS[term.signal];
    return `${spec.phrase(term)} ${OP_WORDS[term.op]} ${formatReading(spec, term.threshold)}`;
  }
  const conditions = term.where.map((c) => PAYMENT_OUT.fields[c.field].phrase(c.op, c.value));
  return `no payment out in the last ${PAYMENT_OUT.windowHours}h ${conditions.join(" and ")}`;
}

/**
 * The "I'll check: …" line, written from the structured check alone (never the
 * model's prose), so what the member confirms is exactly what is evaluated.
 */
export function describeCheck(check: Check): string {
  const joined = check.terms.map(describeTerm).join(check.mode === "all" ? ", and " : ", or ");
  const action = check.onBreak ? ` ${describeAction(check.onBreak)}` : "";
  const once = hasPriceLevel(check) ? ` ${ONE_SHOT_NOTE}` : "";
  return `I'll check that ${joined}.${action}${once}`;
}

/** Said under a price-level rule: it fires once, then turns itself off. */
export const ONE_SHOT_NOTE = "A price level fires once: the rule then turns itself off, and can be turned on again to re-arm.";

/** "If it breaks: Thresh drafts a vote to swap 50% of SOL into JUP." Written from the action alone. */
export function describeAction(action: OnBreak): string {
  const amount = "percent" in action.amount ? `${action.amount.percent}% of ${action.from}` : `${action.amount.units} ${action.from}`;
  return `If it breaks: Thresh drafts a vote to swap ${amount} into ${action.to.symbol}.`;
}

/** The families a check touches, in registry order: the Rules tab filters on these. */
export function checkFamilies(check: Check): Family[] {
  const found = new Set<Family>(check.terms.map((t) => (t.type === "metric" ? SIGNALS[t.signal].family : PAYMENT_OUT.family)));
  return FAMILIES.filter((f) => found.has(f));
}
