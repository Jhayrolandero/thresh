import type { PaymentOut } from "@/features/treasury/domain/payments";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { SOURCE_PAYMENTS, type AlertDraft, type PaymentFacts } from "./alert";
import { tokenAmount, usd } from "./format-facts";

/** The window "first payment to this address" looks back over (what the transfers read covers). */
export const PAYMENT_WINDOW_DAYS = 30;
/** More new payments than this in one tick are not all alerted: the newest are, the rest are counted. */
export const MAX_PAYMENT_ALERTS_PER_TICK = 10;

/** Where payment watching stands: the newest payment seen (its time and key), null until a baseline was taken. */
export type PaymentCursor = { time: Date | null; key: string | null } | null;

export type PaymentDetection = {
  alerts: AlertDraft[];
  /** More new payments than MAX_PAYMENT_ALERTS_PER_TICK: how many were left out. */
  skipped: number;
  /** The cursor to store; null leaves it as it was (nothing was read). */
  cursor: { time: Date | null; key: string };
  /** True on the first read: the payments seen are the baseline, no alerts. */
  baseline: boolean;
};

export const paymentKey = (p: Pick<PaymentOut, "transferId">): string => `payment:${p.transferId}`;

/**
 * Pure: payments out newer than the cursor become alerts. The first read of a
 * treasury (no cursor) only records where it stands, so a treasury with a
 * month of history does not flood its group. Payments are read newest first.
 */
export function detectPaymentsOut(treasuryId: string, payments: PaymentOut[], cursor: PaymentCursor): PaymentDetection {
  const newest = payments.reduce<PaymentOut | null>((best, p) => (best === null || Date.parse(p.at) > Date.parse(best.at) ? p : best), null);
  const baselineCursor = { time: newest ? new Date(newest.at) : (cursor?.time ?? null), key: newest ? paymentKey(newest) : (cursor?.key ?? "none") };
  if (cursor === null) return { alerts: [], skipped: 0, cursor: baselineCursor, baseline: true };

  const since = cursor.time?.getTime() ?? Number.NEGATIVE_INFINITY;
  const fresh = payments.filter((p) => Date.parse(p.at) > since).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const kept = fresh.slice(-MAX_PAYMENT_ALERTS_PER_TICK);
  const advanced = newest && Date.parse(newest.at) > since ? baselineCursor : { time: cursor.time, key: cursor.key ?? "none" };
  return { alerts: kept.map((p) => toAlert(treasuryId, p)), skipped: fresh.length - kept.length, cursor: advanced, baseline: false };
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
