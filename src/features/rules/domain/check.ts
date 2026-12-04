import { z } from "zod";

import { ANY_COIN, PAYMENT_FIELD_NAMES, PAYMENT_OUT, SIGNAL_NAMES, SIGNALS, WINDOWS } from "./signals";

/**
 * The check language (version 1): what a rule in the member's own words is
 * compiled into. A check holds when its terms hold (mode "all": every term,
 * "any": at least one); a broken rule is a check that does not hold.
 *  - metric term: a signal compared to a threshold, e.g. coin_share(any) <= 40.
 *  - payments term: holds when no payment out in the last 24h matches every
 *    condition, e.g. amount_usd > 2000 and to_new_address = true.
 * Signal and field names come from the registry (signals.ts).
 */
export const CHECK_VERSION = 1;

export const METRIC_OPS = [">", ">=", "<", "<="] as const;
export type MetricOp = (typeof METRIC_OPS)[number];
export const PAYMENT_OPS = [">", ">=", "<", "<=", "=", "!="] as const;
export type PaymentOp = (typeof PAYMENT_OPS)[number];

const MAX_TERMS = 4;

export const metricTermSchema = z
  .object({
    type: z.literal("metric"),
    signal: z.enum(SIGNAL_NAMES),
    coin: z.string().trim().min(1).max(20).optional(),
    window: z.enum(WINDOWS).optional(),
    op: z.enum(METRIC_OPS),
    threshold: z.number().finite(),
    /** Close from this value on (in the direction of the threshold); default: 80% of the way to it. */
    closeAt: z.number().finite().optional(),
  })
  .superRefine((term, ctx) => {
    const spec = SIGNALS[term.signal];
    if (spec.coin === "required" && !term.coin) ctx.addIssue({ code: "custom", path: ["coin"], message: `${term.signal} needs a coin (a ticker or "${ANY_COIN}")` });
    if (spec.coin === "none" && term.coin) ctx.addIssue({ code: "custom", path: ["coin"], message: `${term.signal} takes no coin` });
    if (spec.window === "required" && !term.window) ctx.addIssue({ code: "custom", path: ["window"], message: `${term.signal} needs a window` });
    if (spec.window === "none" && term.window) ctx.addIssue({ code: "custom", path: ["window"], message: `${term.signal} takes no window` });
  });

export const paymentConditionSchema = z
  .object({
    field: z.enum(PAYMENT_FIELD_NAMES),
    op: z.enum(PAYMENT_OPS),
    value: z.union([z.number().finite(), z.string().trim().min(1).max(20), z.boolean()]),
  })
  .superRefine((cond, ctx) => {
    const type = PAYMENT_OUT.fields[cond.field].type;
    if (typeof cond.value !== type) ctx.addIssue({ code: "custom", path: ["value"], message: `${cond.field} takes a ${type}` });
    if (type !== "number" && cond.op !== "=" && cond.op !== "!=") ctx.addIssue({ code: "custom", path: ["op"], message: `${cond.field} takes = or !=` });
  });

export const paymentsTermSchema = z.object({
  type: z.literal("payments"),
  where: z.array(paymentConditionSchema).min(1).max(MAX_TERMS),
});

export const termSchema = z.discriminatedUnion("type", [metricTermSchema, paymentsTermSchema]);

export const checkSchema = z.object({
  version: z.literal(CHECK_VERSION),
  mode: z.enum(["all", "any"]),
  terms: z.array(termSchema).min(1).max(MAX_TERMS),
});

export type MetricTerm = z.output<typeof metricTermSchema>;
export type PaymentCondition = z.output<typeof paymentConditionSchema>;
export type PaymentsTerm = z.output<typeof paymentsTermSchema>;
export type Term = z.output<typeof termSchema>;
export type Check = z.output<typeof checkSchema>;

/** Tickers upper case, "any" lower case, so equal rules compare equal. */
function normalizeTerm(term: Term): Term {
  if (term.type === "payments") {
    return { ...term, where: term.where.map((c) => (c.field === "token" && typeof c.value === "string" ? { ...c, value: c.value.toUpperCase() } : c)) };
  }
  if (!term.coin) return term;
  return { ...term, coin: term.coin.toLowerCase() === ANY_COIN ? ANY_COIN : term.coin.toUpperCase() };
}

/** A check from anywhere (the model, a form, the database): the parsed check, or why it is not one. */
export function parseCheck(input: unknown): { ok: true; check: Check } | { ok: false; error: string } {
  const parsed = checkSchema.safeParse(input);
  if (parsed.success) return { ok: true, check: { ...parsed.data, terms: parsed.data.terms.map(normalizeTerm) } };
  const issue = parsed.error.issues[0];
  return { ok: false, error: `${issue.path.join(".") || "check"}: ${issue.message}` };
}

/** True when a check reads 7-day history (price history is only fetched then). */
export function needsHistory(check: Check): boolean {
  return check.terms.some((t) => t.type === "metric" && t.window === "7d");
}

/** Builders for checks written in code (starter rules, tests). */
export const metric = (term: Omit<MetricTerm, "type">): MetricTerm => ({ type: "metric", ...term });
export const payments = (...where: PaymentCondition[]): PaymentsTerm => ({ type: "payments", where });
export const allOf = (...terms: Term[]): Check => ({ version: CHECK_VERSION, mode: "all", terms });
