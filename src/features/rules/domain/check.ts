import { z } from "zod";

import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { ANY_COIN, PAYMENT_FIELD_NAMES, PAYMENT_OUT, SIGNAL_NAMES, SIGNALS, WINDOWS } from "./signals";

/**
 * The check language (version 1): what a rule in the member's own words is
 * compiled into. A check holds when its terms hold (mode "all": every term,
 * "any": at least one); a broken rule is a check that does not hold.
 *  - metric term: a signal compared to a threshold, e.g. coin_share(any) <= 40.
 *  - payments term: holds when no payment out in the last 24h matches every
 *    condition, e.g. amount_usd > 2000 and to_new_address = true.
 * Signal and field names come from the registry (signals.ts).
 * A check may carry one action for when it breaks (onBreak, optional, so
 * every stored version-1 check still reads the same): swap part of one coin
 * the treasury holds into another Solana token, inside the vault. Thresh then
 * drafts a Squads vote for that swap; members approve it (mainnet only, devnet
 * keeps its stand-in transfer).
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
    if (spec.priceLevel && term.coin?.toLowerCase() === ANY_COIN) ctx.addIssue({ code: "custom", path: ["coin"], message: `${term.signal} takes one coin, not "${ANY_COIN}"` });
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

/** A token to swap into, resolved to its Solana mainnet mint (CoinGecko) when the rule was compiled. */
export const swapTokenSchema = z.object({
  symbol: z.string().trim().min(1).max(20),
  mint: z.string().refine(isSolanaAddress, "not a Solana address"),
  decimals: z.number().int().min(0).max(18),
});

/** How much to swap: a share of the position (percent, 0-100) or a fixed number of tokens (a decimal string). */
export const swapAmountSchema = z.union([
  z.object({ percent: z.number().gt(0).max(100) }).strict(),
  z.object({ units: z.string().regex(/^\d+(\.\d+)?$/, "a plain decimal number").refine((u) => Number(u) > 0, "more than zero") }).strict(),
]);

export const onBreakSchema = z.object({
  kind: z.literal("swap"),
  /** A ticker the treasury holds. */
  from: z.string().trim().min(1).max(20),
  to: swapTokenSchema,
  amount: swapAmountSchema,
});

export const checkSchema = z.object({
  version: z.literal(CHECK_VERSION),
  mode: z.enum(["all", "any"]),
  terms: z.array(termSchema).min(1).max(MAX_TERMS),
  onBreak: onBreakSchema.optional(),
});

export type MetricTerm = z.output<typeof metricTermSchema>;
export type PaymentCondition = z.output<typeof paymentConditionSchema>;
export type PaymentsTerm = z.output<typeof paymentsTermSchema>;
export type Term = z.output<typeof termSchema>;
export type Check = z.output<typeof checkSchema>;
export type OnBreak = z.output<typeof onBreakSchema>;
export type SwapToken = z.output<typeof swapTokenSchema>;
export type SwapAmount = z.output<typeof swapAmountSchema>;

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
  if (parsed.success) {
    const { onBreak, ...rest } = parsed.data;
    const check: Check = { ...rest, terms: rest.terms.map(normalizeTerm) };
    if (onBreak) check.onBreak = { ...onBreak, from: onBreak.from.toUpperCase(), to: { ...onBreak.to, symbol: onBreak.to.symbol.toUpperCase() } };
    return { ok: true, check };
  }
  const issue = parsed.error.issues[0];
  return { ok: false, error: `${issue.path.join(".") || "check"}: ${issue.message}` };
}

/** True when a check reads 7-day history (price history is only fetched then). */
export function needsHistory(check: { terms: readonly { type: string; window?: string }[] }): boolean {
  return check.terms.some((t) => t.type === "metric" && t.window === "7d");
}

/** True when a check holds a price level: its rule fires once, then is switched off (see SignalSpec.priceLevel). */
export function hasPriceLevel(check: Check): boolean {
  return check.terms.some((t) => t.type === "metric" && SIGNALS[t.signal].priceLevel === true);
}

/** Builders for checks written in code (starter rules, tests). */
export const metric = (term: Omit<MetricTerm, "type">): MetricTerm => ({ type: "metric", ...term });
export const payments = (...where: PaymentCondition[]): PaymentsTerm => ({ type: "payments", where });
export const allOf = (...terms: Term[]): Check => ({ version: CHECK_VERSION, mode: "all", terms });
