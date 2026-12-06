import type { Check, MetricTerm, PaymentCondition, PaymentsTerm, Term } from "./check";
import { formatUsd } from "./format";
import { PAYMENT_OUT, SIGNALS, formatReading, type Bound } from "./signals";
import type { RuleSnapshot, SnapshotPayment } from "./snapshot";

export const RULE_STATUSES = ["broken", "close", "unknown", "ok"] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];

/** One rule checked against one snapshot. */
export type RuleCheck = {
  status: RuleStatus;
  /** Short reading for the "Now" column, e.g. "SOL 55%", "1 in 24h", "−2.3%". */
  now: string;
  /** One sentence: what was found, or why it could not be checked. */
  detail: string;
  /** How far toward the limit, 0..1 (1 = at or past it), for the "How close" bar; null when unknown. */
  ratio: number | null;
};

/** By default a rule is "close" from 80% of the way to its limit (our choice). */
export const CLOSE_RATIO = 0.8;

type TermResult = { state: "holds" | "fails" | "unknown"; close: boolean; ratio: number | null; now: string; detail: string };

export const compare = (value: number, op: string, target: number | string | boolean): boolean => {
  switch (op) {
    case ">": return value > Number(target);
    case ">=": return value >= Number(target);
    case "<": return value < Number(target);
    case "<=": return value <= Number(target);
    default: return false;
  }
};

/**
 * How far a value has gone toward a limit, 0 (far) to 1 (at it). A cap (T > 0,
 * value must stay under): value / T. A floor (T > 0, value must stay over):
 * T / value. A drop limit (T < 0, value must stay over): value / T once negative.
 */
function towardLimit(value: number, threshold: number, bound: Bound): number {
  if (threshold === 0) return value === 0 ? 1 : 0;
  let ratio: number;
  if (bound === "upper") ratio = threshold > 0 ? value / threshold : value < 0 ? threshold / value : 1;
  else ratio = threshold > 0 ? (value > 0 ? threshold / value : 1) : value < 0 ? value / threshold : 0;
  return Math.max(0, Math.min(1, ratio));
}

function evaluateMetric(term: MetricTerm, snapshot: RuleSnapshot): TermResult {
  const spec = SIGNALS[term.signal];
  const bound: Bound = term.op === "<" || term.op === "<=" ? "upper" : "lower";
  const reading = spec.read(snapshot, term, bound);
  if ("unknown" in reading) return { state: "unknown", close: false, ratio: null, now: "unknown", detail: reading.unknown };

  const shown = formatReading(spec, reading.value);
  const now = reading.subject && term.coin ? `${reading.subject} ${shown}` : shown;
  const holds = compare(reading.value, term.op, term.threshold);
  // Some coins had no value: a breach among the others still counts, but "holds" can't be claimed.
  if (holds && reading.incomplete) return { state: "unknown", close: false, ratio: null, now: "unknown", detail: reading.incomplete };
  const ratio = holds ? towardLimit(reading.value, term.threshold, bound) : 1;
  const close =
    holds &&
    (term.closeAt === undefined ? ratio >= CLOSE_RATIO : bound === "upper" ? reading.value >= term.closeAt : reading.value <= term.closeAt);
  const subject = spec.phrase(term).replace(/^every coin's/, `${reading.subject ?? "the worst coin"}'s`);
  const limit = formatReading(spec, term.threshold);
  const detail = holds
    ? `${capitalize(subject)} is ${shown}${close ? ", close to" : "; the limit is"} ${limit}.`
    : `${capitalize(subject)} is ${shown}, past the ${limit} limit.`;
  return { state: holds ? "holds" : "fails", close, ratio, now, detail };
}

type Match = "yes" | "no" | "maybe";

function matchPayment(payment: SnapshotPayment, where: PaymentCondition[]): Match {
  let maybe = false;
  for (const cond of where) {
    const value = PAYMENT_OUT.fields[cond.field].read(payment);
    if (value === null) {
      maybe = true;
      continue;
    }
    const ok =
      cond.op === "=" ? value === cond.value : cond.op === "!=" ? value !== cond.value : typeof value === "number" && compare(value, cond.op, cond.value);
    if (!ok) return "no";
  }
  return maybe ? "maybe" : "yes";
}

/** The amount limits loosened to 80%: a payment that matches these is "close". */
function nearConditions(where: PaymentCondition[]): PaymentCondition[] | null {
  if (!where.some((c) => c.field === "amount_usd" && (c.op === ">" || c.op === ">="))) return null;
  return where.map((c) => (c.field === "amount_usd" && (c.op === ">" || c.op === ">=") ? { ...c, value: Number(c.value) * CLOSE_RATIO } : c));
}

function evaluatePayments(term: PaymentsTerm, snapshot: RuleSnapshot): TermResult {
  if (snapshot.payments.status !== "ok") return { state: "unknown", close: false, ratio: null, now: "unknown", detail: snapshot.payments.reason };
  const items = snapshot.payments.data.items;
  const matches = items.map((p) => matchPayment(p, term.where));
  const hits = items.filter((_, i) => matches[i] === "yes");
  const maybes = matches.filter((m) => m === "maybe").length;
  const hours = PAYMENT_OUT.windowHours;

  if (hits.length > 0) {
    const largest = Math.max(...hits.map((p) => p.amountUsd ?? 0));
    const sized = largest > 0 ? ` (largest ${formatUsd(largest)})` : "";
    return {
      state: "fails",
      close: false,
      ratio: 1,
      now: `${hits.length} in ${hours}h`,
      detail: `${hits.length} payment${hits.length === 1 ? "" : "s"} out in the last ${hours}h matched${sized}.`,
    };
  }
  if (!snapshot.payments.data.complete) {
    return {
      state: "unknown",
      close: false,
      ratio: null,
      now: "unknown",
      detail: `Only the latest transfers were read, and they don't reach back ${hours}h: some payments in that time were not checked.`,
    };
  }
  if (maybes > 0) {
    return {
      state: "unknown",
      close: false,
      ratio: null,
      now: "unknown",
      detail: `${maybes} payment${maybes === 1 ? "" : "s"} in the last ${hours}h could not be judged: no price, or the 30-day history was cut short.`,
    };
  }
  const near = nearConditions(term.where);
  const close = near !== null && items.some((p) => matchPayment(p, near) === "yes");
  const amountLimit = term.where.find((c) => c.field === "amount_usd" && (c.op === ">" || c.op === ">="));
  const otherConds = term.where.filter((c) => c !== amountLimit);
  const candidates = items.filter((p) => otherConds.length === 0 || matchPayment(p, otherConds) === "yes");
  const ratio = amountLimit
    ? Math.min(1, Math.max(0, ...candidates.map((p) => (p.amountUsd ?? 0) / Number(amountLimit.value))))
    : 0;
  return {
    state: "holds",
    close,
    ratio,
    now: items.length === 0 ? `none in ${hours}h` : `0 of ${items.length} in ${hours}h`,
    detail:
      items.length === 0
        ? `No payments out in the last ${hours}h.`
        : `${items.length} payment${items.length === 1 ? "" : "s"} out in the last ${hours}h; none matched${close ? ", one came close" : ""}.`,
  };
}

const evaluateTerm = (term: Term, snapshot: RuleSnapshot): TermResult =>
  term.type === "metric" ? evaluateMetric(term, snapshot) : evaluatePayments(term, snapshot);

/**
 * Pure: a check against a snapshot. "all": broken if any term fails; unknown
 * if none fails but one cannot be read; close if a term is close. "any": ok if
 * a term holds (close only if every holding term is close); broken if all fail.
 */
export function evaluateCheck(check: Check, snapshot: RuleSnapshot): RuleCheck {
  const results = check.terms.map((t) => evaluateTerm(t, snapshot));
  const failing = results.find((r) => r.state === "fails");
  const unknownOne = results.find((r) => r.state === "unknown");
  const holding = results.filter((r) => r.state === "holds");

  if (check.mode === "all") {
    if (failing) return { status: "broken", now: failing.now, detail: failing.detail, ratio: 1 };
    if (unknownOne) return { status: "unknown", now: unknownOne.now, detail: unknownOne.detail, ratio: null };
    const worst = holding.reduce((a, b) => ((b.ratio ?? 0) > (a.ratio ?? 0) ? b : a));
    const close = holding.find((r) => r.close);
    const shown = close ?? worst;
    return { status: close ? "close" : "ok", now: shown.now, detail: shown.detail, ratio: worst.ratio };
  }

  if (holding.length > 0) {
    const best = holding.reduce((a, b) => ((b.ratio ?? 0) < (a.ratio ?? 0) ? b : a));
    return { status: holding.every((r) => r.close) ? "close" : "ok", now: best.now, detail: best.detail, ratio: best.ratio };
  }
  if (unknownOne) return { status: "unknown", now: unknownOne.now, detail: unknownOne.detail, ratio: null };
  return { status: "broken", now: failing!.now, detail: failing!.detail, ratio: 1 };
}

/** Most urgent first: broken, close, unknown, ok. */
export const STATUS_RANK: Record<RuleStatus, number> = { broken: 0, close: 1, unknown: 2, ok: 3 };

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
