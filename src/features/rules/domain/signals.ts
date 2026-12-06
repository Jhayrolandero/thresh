import { formatPct, formatPrice, formatUsd } from "./format";
import { sharedTickerReason, type RuleSnapshot, type SnapshotCoin, type SnapshotPayment } from "./snapshot";

/**
 * The harness's capability set: every signal a rule can be checked on, in one
 * place. The compile_rule tool's description and schema, the evaluator and the
 * "I'll check" text are all generated from here, so adding a capability is
 * adding one entry. Anything not listed here cannot be checked, and a rule
 * that needs it is declined, never approximated.
 */

export const FAMILIES = ["Mix", "Stablecoins", "Price", "Payments"] as const;
export type Family = (typeof FAMILIES)[number];

/** A coin is named by its ticker; "any" means every coin the treasury holds (the worst one decides). */
export const ANY_COIN = "any";
export const WINDOWS = ["24h", "7d"] as const;
export type Window = (typeof WINDOWS)[number];

/** Which way the limit points: "upper" for < and <=, "lower" for > and >=. For "any" coin it picks the worst coin. */
export type Bound = "upper" | "lower";
export type SignalArgs = { coin?: string; window?: Window };
/**
 * A value with what it is about ("SOL"), or why it cannot be read. For "any"
 * coin, `incomplete` says which coins had no value: the reading can then prove
 * a breach, but not that the rule holds.
 */
export type Reading = { value: number; subject?: string; incomplete?: string } | { unknown: string };

export type SignalSpec = {
  family: Family;
  /** For the model: what the number is. */
  description: string;
  unit: "pct" | "usd";
  /** Changes are shown with a sign (+4.1%, −2.3%). */
  signed: boolean;
  /**
   * A price level: one coin's USD price against a level the member names. Such a rule is shown with cents, names
   * one coin (never "any"), is refused when the price is already past the level, and fires once: after its
   * alert the rule is switched off (our choice, to confirm), so cent-level jitter around the level cannot repeat it.
   */
  priceLevel?: true;
  coin: "required" | "none";
  window: "required" | "none";
  /** The data source behind it, as shown to members. */
  source: string;
  /** Noun phrase for "I'll check that …". */
  phrase(args: SignalArgs): string;
  read(snapshot: RuleSnapshot, args: SignalArgs, bound: Bound): Reading;
};

const BALANCES = "CoinGecko wallet balances";
const HISTORY = "CoinGecko price history";

const coinName = (coin: string | undefined) => (coin === ANY_COIN ? "every coin" : (coin ?? "").toUpperCase());
const possessive = (coin: string | undefined) => (coin === ANY_COIN ? "every coin's" : `${coinName(coin)}'s`);
const windowWords = (window: Window | undefined) => (window === "7d" ? "7-day" : "24h");

/** The worst coin for the bound: the largest value under an upper limit, the smallest under a lower one. */
function worst(values: { subject: string; value: number }[], bound: Bound): Reading | null {
  if (values.length === 0) return null;
  const pick = values.reduce((a, b) => (bound === "upper" ? (b.value > a.value ? b : a) : b.value < a.value ? b : a));
  return { value: pick.value, subject: pick.subject };
}

function coinReading(
  snapshot: RuleSnapshot,
  args: SignalArgs,
  bound: Bound,
  valueOf: (coin: SnapshotCoin) => number | null,
  missing: string,
): Reading {
  if (snapshot.holdings.status !== "ok") return { unknown: snapshot.holdings.reason };
  const coins = snapshot.holdings.data.coins;
  if (coins.length === 0) return { unknown: "No priced holdings to check." };
  if (args.coin === ANY_COIN) {
    const values = coins.flatMap((c) => {
      const value = valueOf(c);
      return value === null ? [] : [{ subject: c.symbol, value }];
    });
    const reading = worst(values, bound);
    if (!reading) return { unknown: missing };
    const unread = coins.filter((c) => valueOf(c) === null).map((c) => c.symbol);
    return unread.length === 0 ? reading : { ...reading, incomplete: `${missing.replace(/ for these \w+\.$/, "")} for ${listCoins(unread)}, so not every coin could be checked.` };
  }
  const symbol = (args.coin ?? "").toUpperCase();
  const coin = coins.find((c) => c.symbol === symbol);
  if (!coin) return { unknown: `${symbol} is not held by this treasury.` };
  const value = valueOf(coin);
  return value === null ? { unknown: missing } : { value, subject: symbol };
}

const COINS_LISTED = 3;

function listCoins(symbols: string[]): string {
  const shown = symbols.slice(0, COINS_LISTED).join(", ");
  return symbols.length > COINS_LISTED ? `${shown} and ${symbols.length - COINS_LISTED} more` : shown;
}

const SIGNAL_SPECS = {
  coin_share: {
    family: "Mix",
    description: 'A coin\'s share of the treasury\'s total value, in percent (0-100). coin: a ticker, or "any" for every coin.',
    unit: "pct",
    signed: false,
    coin: "required",
    window: "none",
    source: BALANCES,
    phrase: ({ coin }) => `${possessive(coin)} share of the treasury`,
    read: (s, args, bound) => coinReading(s, args, bound, (c) => c.sharePct, "No priced holdings to check."),
  },
  stable_share: {
    family: "Stablecoins",
    description: "Dollar stablecoins (USDC, USDT, PYUSD) as a share of the treasury's total value, in percent (0-100).",
    unit: "pct",
    signed: false,
    coin: "none",
    window: "none",
    source: BALANCES,
    phrase: () => "the stablecoin share of the treasury",
    read: (s) => {
      if (s.holdings.status !== "ok") return { unknown: s.holdings.reason };
      if (s.holdings.data.totalValueUsd <= 0) return { unknown: "No priced holdings to check." };
      return { value: s.holdings.data.stableSharePct };
    },
  },
  stable_value_usd: {
    family: "Stablecoins",
    description: "Dollars held in stablecoins (USDC, USDT, PYUSD), in USD.",
    unit: "usd",
    signed: false,
    coin: "none",
    window: "none",
    source: BALANCES,
    phrase: () => "the value held in stablecoins",
    read: (s) => (s.holdings.status === "ok" ? { value: s.holdings.data.stableValueUsd } : { unknown: s.holdings.reason }),
  },
  total_value_usd: {
    family: "Mix",
    description: "The treasury's total value, in USD.",
    unit: "usd",
    signed: false,
    coin: "none",
    window: "none",
    source: BALANCES,
    phrase: () => "the treasury's total value",
    read: (s) => (s.holdings.status === "ok" ? { value: s.holdings.data.totalValueUsd } : { unknown: s.holdings.reason }),
  },
  coin_price_usd: {
    family: "Price",
    description: "One coin's price per unit, in USD (a level such as $57). coin: a ticker (not \"any\").",
    unit: "usd",
    signed: false,
    priceLevel: true,
    coin: "required",
    window: "none",
    source: BALANCES,
    phrase: ({ coin }) => `${coinName(coin)}'s price`,
    read: (s, args, bound) => {
      if (args.coin === ANY_COIN) return { unknown: "A price level needs one coin, not every coin." };
      const shared = s.holdings.status === "ok" && s.holdings.data.coins.some((c) => c.symbol === (args.coin ?? "").toUpperCase() && c.tickerShared);
      if (shared) return { unknown: sharedTickerReason(coinName(args.coin)) };
      return coinReading(s, args, bound, (c) => c.priceUsd, `${coinName(args.coin)} has no USD price to check (devnet coins have none).`);
    },
  },
  coin_change: {
    family: "Price",
    description: 'A coin\'s price change over the window, in percent (a 15% drop is -15). coin: a ticker, or "any" for every coin. window: "24h" or "7d".',
    unit: "pct",
    signed: true,
    coin: "required",
    window: "required",
    source: `${BALANCES} (24h) · ${HISTORY} (7d)`,
    phrase: ({ coin, window }) => `${possessive(coin)} ${windowWords(window)} price change`,
    read: (s, args, bound) => {
      if (args.window === "7d") {
        if (s.history.status !== "ok") return { unknown: s.history.reason };
        const changes = s.history.data.coinChange7dPct;
        return coinReading(s, args, bound, (c) => changes[c.symbol] ?? null, "No 7-day price history for these coins.");
      }
      return coinReading(s, args, bound, (c) => c.change24hPct, "No 24h price change for these coins.");
    },
  },
  total_change: {
    family: "Price",
    description: 'The whole treasury\'s value change over the window at today\'s holdings, in percent (a 10% loss is -10). window: "24h" or "7d".',
    unit: "pct",
    signed: true,
    coin: "none",
    window: "required",
    source: `${BALANCES} (24h) · ${HISTORY} (7d)`,
    phrase: ({ window }) => `the treasury's ${windowWords(window)} value change`,
    read: (s, args) => {
      if (args.window === "7d") {
        if (s.history.status !== "ok") return { unknown: s.history.reason };
        const change = s.history.data.change7dPct;
        return change === null ? { unknown: "No 7-day price history for these holdings." } : { value: change };
      }
      if (s.holdings.status !== "ok") return { unknown: s.holdings.reason };
      const change = s.holdings.data.change24hPct;
      return change === null ? { unknown: "No 24h price change for these holdings." } : { value: change };
    },
  },
} satisfies Record<string, SignalSpec>;

export type SignalName = keyof typeof SIGNAL_SPECS;
export const SIGNALS: Record<SignalName, SignalSpec> = SIGNAL_SPECS;
export const SIGNAL_NAMES = Object.keys(SIGNALS) as [SignalName, ...SignalName[]];
export const signalSpec = (name: SignalName): SignalSpec => SIGNALS[name];

/** A field of one payment out; a payments term matches payments on these. */
export type PaymentFieldSpec = {
  type: "number" | "string" | "boolean";
  description: string;
  /** null: this payment's value is not known (no price, or the history was cut short). */
  read(payment: SnapshotPayment): number | string | boolean | null;
  /** Words for "I'll check that no payment …" with the op and value filled in. */
  phrase(op: string, value: number | string | boolean): string;
};

const AMOUNT_WORDS: Record<string, string> = { ">": "is over", ">=": "is at least", "<": "is under", "<=": "is at most", "=": "is exactly" };

/** The payment_out signal: payments out of the treasury in the last 24 hours. */
export const PAYMENT_OUT = {
  family: "Payments" as Family,
  description: "Payments out of the treasury in the last 24 hours (SPL tokens, from CoinGecko wallet transfers). A payments term holds when NO payment matches all of its conditions.",
  source: "CoinGecko wallet transfers",
  windowHours: 24,
  fields: {
    amount_usd: {
      type: "number",
      description: "the payment's value in USD at today's price",
      read: (p) => p.amountUsd,
      phrase: (op, value) => `${AMOUNT_WORDS[op] ?? op} ${formatUsd(Number(value))}`,
    },
    token: {
      type: "string",
      description: 'ticker of the token paid, e.g. "USDC"',
      read: (p) => p.token,
      phrase: (op, value) => (op === "=" ? `is in ${String(value).toUpperCase()}` : `is not in ${String(value).toUpperCase()}`),
    },
    to_new_address: {
      type: "boolean",
      description: "true when no earlier payment in the last 30 days went to this address",
      read: (p) => p.toNewAddress,
      phrase: (op, value) => ((op === "=") === (value === true) ? "goes to a new address" : "goes to a known address"),
    },
  } satisfies Record<string, PaymentFieldSpec>,
};
export type PaymentField = keyof typeof PAYMENT_OUT.fields;
export const PAYMENT_FIELD_NAMES = Object.keys(PAYMENT_OUT.fields) as [PaymentField, ...PaymentField[]];

/** A reading as shown in the "Now" column: "SOL 55%", "−2.3%", "$12,400". */
export function formatReading(spec: Pick<SignalSpec, "unit" | "signed" | "priceLevel">, value: number): string {
  if (spec.unit === "usd") return spec.priceLevel ? formatPrice(value) : formatUsd(value);
  return formatPct(value, { sign: spec.signed });
}

/** What the model is told about the signals: generated, so it always matches the registry. levels: false leaves out price levels (starter ideas are never one). */
export function describeSignals({ levels = true }: { levels?: boolean } = {}): string {
  const metrics = SIGNAL_NAMES.filter((name) => levels || !SIGNALS[name].priceLevel).map((name) => {
    const spec = SIGNALS[name];
    const args = [spec.coin === "required" ? "coin" : null, spec.window === "required" ? "window" : null].filter(Boolean);
    return `- ${name}${args.length ? ` (${args.join(", ")})` : ""}: ${spec.description}`;
  });
  const fields = PAYMENT_FIELD_NAMES.map((name) => `  - ${name} (${PAYMENT_OUT.fields[name].type}): ${PAYMENT_OUT.fields[name].description}`);
  return [...metrics, `- payment_out: ${PAYMENT_OUT.description} Fields:`, ...fields].join("\n");
}
