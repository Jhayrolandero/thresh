import type { PaymentOut } from "@/features/treasury/domain/payments";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { SOURCE_PAYMENTS, type AlertDraft, type PaymentFacts } from "./alert";
import { tokenAmount, usd } from "./format-facts";

/** The window "first payment to this address" looks back over (what the transfers read covers). */
export const PAYMENT_WINDOW_DAYS = 30;
/** More new payments than this in one tick: the oldest are alerted now, the rest on the next ticks. */
export const MAX_PAYMENT_ALERTS_PER_TICK = 10;

/**
 * Where payment watching stands: the time of the newest payment dealt with, and the keys of the payments
 * dealt with at exactly that time (several transfers can share a timestamp, and one can be indexed late).
 * null until a baseline was taken.
 */
export type PaymentCursor = { time: Date | null; keys: string[] } | null;

export type PaymentDetection = {
  alerts: AlertDraft[];
  /** New payments beyond MAX_PAYMENT_ALERTS_PER_TICK: left for the next ticks (the cursor stays before them). */
  deferred: number;
  /** The cursor to store. */
  cursor: NonNullable<PaymentCursor>;
  /** True on the first read: the payments seen are the baseline, no alerts. */
  baseline: boolean;
};

export const paymentKey = (p: Pick<PaymentOut, "transferId">): string => `payment:${p.transferId}`;

const timeOf = (p: PaymentOut): number => Date.parse(p.at);
const oldestFirst = (a: PaymentOut, b: PaymentOut): number => timeOf(a) - timeOf(b) || a.transferId.localeCompare(b.transferId);

/**
 * Pure: payments out the cursor has not dealt with become alerts, oldest first. The read overlaps the
 * cursor's own timestamp (at or after it), and a payment there is new unless its key is in the cursor,
 * so a transfer indexed late with the same timestamp is not missed. The first read of a treasury
 * (no cursor) only records where it stands, so a month of history does not flood the group. When more
 * than MAX_PAYMENT_ALERTS_PER_TICK are new, the cursor moves only through the last one alerted.
 */
export function detectPaymentsOut(treasuryId: string, payments: PaymentOut[], cursor: PaymentCursor): PaymentDetection {
  const sorted = [...payments].sort(oldestFirst);
  const newest = sorted.at(-1);

  if (cursor === null) {
    const keys = newest ? sorted.filter((p) => timeOf(p) === timeOf(newest)).map(paymentKey) : [];
    return { alerts: [], deferred: 0, cursor: { time: newest ? new Date(newest.at) : null, keys }, baseline: true };
  }

  const since = cursor.time?.getTime() ?? Number.NEGATIVE_INFINITY;
  const seen = new Set(cursor.keys);
  const fresh = sorted.filter((p) => timeOf(p) > since || (timeOf(p) === since && !seen.has(paymentKey(p))));
  const kept = fresh.slice(0, MAX_PAYMENT_ALERTS_PER_TICK);
  const last = kept.at(-1);
  if (!last) return { alerts: [], deferred: 0, cursor, baseline: false };

  const lastTime = timeOf(last);
  const keys = new Set(lastTime === since ? cursor.keys : []);
  for (const p of kept) if (timeOf(p) === lastTime) keys.add(paymentKey(p));
  return {
    alerts: kept.map((p) => toAlert(treasuryId, p)),
    deferred: fresh.length - kept.length,
    cursor: { time: new Date(last.at), keys: [...keys] },
    baseline: false,
  };
}

function toAlert(treasuryId: string, p: PaymentOut): AlertDraft {
  const token = p.symbol?.trim() || shortenAddress(p.tokenAddress);
  const facts: PaymentFacts = {
    kind: "payment_out",
    transferId: p.transferId,
    txHash: p.txHash,
    at: p.at,
    token,
    amount: tokenAmount(p.amount),
    amountUsd: p.valueUsd === null ? null : usd(p.valueUsd),
    toAddress: p.toAddress,
    toAddressShort: shortenAddress(p.toAddress),
    firstToAddress: p.firstToAddress,
    windowDays: PAYMENT_WINDOW_DAYS,
  };
  return {
    kind: "payment_out",
    dedupeKey: `${treasuryId}:${paymentKey(p)}`,
    title: `${facts.amount} ${token} went to ${facts.toAddressShort}.`,
    facts,
    source: SOURCE_PAYMENTS,
    squadDraftId: null,
  };
}
