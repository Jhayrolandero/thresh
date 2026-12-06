/** What Thresh noticed. One alert is one event: a payment out, a big price move, a rule that broke or came back. */
export const ALERT_KINDS = ["payment_out", "price_move", "rule_broken", "rule_recovered"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export const ALERT_KIND_LABEL: Record<AlertKind, string> = {
  payment_out: "Payment out",
  price_move: "Price move",
  rule_broken: "Rule broken",
  rule_recovered: "Rule back to OK",
};

/** The filters of the Alerts tab (HFAlerts minus Holders, which is not in the MVP). */
export const ALERT_FILTERS = [
  { id: "all", label: "All", kinds: ALERT_KINDS },
  { id: "payments", label: "Payments", kinds: ["payment_out"] },
  { id: "prices", label: "Prices", kinds: ["price_move"] },
  { id: "rules", label: "Rules", kinds: ["rule_broken", "rule_recovered"] },
] as const satisfies readonly { id: string; label: string; kinds: readonly AlertKind[] }[];
export type AlertFilterId = (typeof ALERT_FILTERS)[number]["id"];

/** A rule coming back to OK is shown, but not posted to Telegram. */
export const isPostedToTelegram = (kind: AlertKind): boolean => kind !== "rule_recovered";

/**
 * Where an alert is on its way to Telegram. pending: not tried yet · failed_N:
 * N tries failed (a try is made on each tick until MAX_POST_ATTEMPTS) · posted ·
 * not_linked: the treasury had no group when it was made · not_posted: this kind
 * is not posted. The attempt count lives in the status, so the table needs no extra column.
 */
export const TELEGRAM_STATUSES = ["pending", "failed_1", "failed_2", "failed_3", "posted", "not_linked", "not_posted"] as const;
export type TelegramStatus = (typeof TELEGRAM_STATUSES)[number];

export const MAX_POST_ATTEMPTS = 3;

/** Statuses that are tried again on the next tick. */
export const RETRY_STATUSES: readonly TelegramStatus[] = ["pending", "failed_1", "failed_2"];

/** The status after one more failed try. */
export function afterFailedPost(status: TelegramStatus): TelegramStatus {
  if (status === "pending") return "failed_1";
  if (status === "failed_1") return "failed_2";
  return "failed_3";
}

/** An alert is "New" for this long after it was made. */
export const NEW_WINDOW_MS = 24 * 60 * 60 * 1000;
export const isNewAlert = (createdAtMs: number, nowMs: number): boolean => nowMs - createdAtMs < NEW_WINDOW_MS;

/** The vote a rule alert links to, or why there is none. The link itself comes from the draft row. */
export type VoteFact =
  | { status: "drafted" | "already_open" }
  /** swap: the whole line; sell and receive ("0.01 SOL", "1.37 USDC") are what the alert's own wording uses (absent in older alerts). */
  | { status: "suggested"; swap: string; sell?: string; receive?: string }
  | { status: "none"; reason: string };

/** Facts are what the explanation may use: every number in the text must come from here. Values are written the way a member reads them. */
export type PaymentFacts = {
  kind: "payment_out";
  transferId: string;
  txHash: string;
  /** ISO 8601 UTC. */
  at: string;
  token: string;
  amount: string;
  /** At today's price; null when the token has no price. */
  amountUsd: string | null;
  toAddress: string;
  toAddressShort: string;
  /** True: first payment to this address in the window. Null: the window was cut short, so we can't say. */
  firstToAddress: boolean | null;
  windowDays: number;
};
export type Headline = { title: string; sourceName: string | null };
export type PriceFacts = {
  kind: "price_move";
  symbol: string;
  direction: "up" | "down";
  changePct: string;
  windowHours: number;
  sharePct: string;
  valueUsd: string;
  headlines: Headline[];
};
export type RuleFacts = {
  kind: "rule_broken" | "rule_recovered";
  ruleId: string;
  ruleText: string;
  now: string;
  detail: string;
  /** A share rule's limit in percent, when the alert was made (absent for any other rule, and in older alerts). */
  limit?: number;
  vote: VoteFact | null;
  /** A price-level rule that fired: it was switched off after this alert (our choice, to confirm). */
  turnedOff?: true;
  /**
   * A price-level rule's arm when it was read (rules.armed_at as ISO with milliseconds, as in its status key): the rule
   * counts as fired only by a rule_broken alert of the arm it is on now, never one of an earlier or later arm.
   */
  armedAt?: string;
};

/** Said under the alert of a rule that fired and was switched off: written here, never by the model. */
export const TURNED_OFF_NOTE = "Thresh turned this rule off after it fired, so it does not alert again with every price tick. Turn it on again in the Rules tab to re-arm it.";
export type AlertFacts = PaymentFacts | PriceFacts | RuleFacts;

/** An alert before it is explained and stored. */
export type AlertDraft = {
  kind: AlertKind;
  /** Unique per event and treasury: a repeated tick cannot make the same alert twice. */
  dedupeKey: string;
  title: string;
  facts: AlertFacts;
  /** "CoinGecko · wallet transfers": where the facts came from. */
  source: string;
  squadDraftId: string | null;
};

export type NewAlert = AlertDraft & { body: string };

export const SOURCE_PAYMENTS = "CoinGecko · wallet transfers";
export const SOURCE_PRICE = "CoinGecko · price";
export const SOURCE_PRICE_NEWS = "CoinGecko · price and news";
export const SOURCE_RULES = "Rule check · CoinGecko data";
