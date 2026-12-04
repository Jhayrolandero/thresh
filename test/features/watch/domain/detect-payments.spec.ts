import { describe, expect, it } from "vitest";

import { MAX_PAYMENT_ALERTS_PER_TICK, detectPaymentsOut } from "@/features/watch/domain/detect-payments";
import type { PaymentOut } from "@/features/treasury/domain/payments";

const pay = (id: string, at: string, over: Partial<PaymentOut> = {}): PaymentOut => ({
  transferId: id,
  txHash: `tx-${id}`,
  at,
  amount: 4000,
  symbol: "USDC",
  tokenAddress: "mintA",
  toAddress: "7Gk2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9vQp",
  valueUsd: 4000,
  firstToAddress: true,
  ...over,
});

describe("detectPaymentsOut", () => {
  const payments = [pay("c", "2026-12-03T00:00:00Z"), pay("b", "2026-12-02T00:00:00Z"), pay("a", "2026-12-01T00:00:00Z")];

  it("only records a baseline on the first read: no alerts for a month of history", () => {
    const found = detectPaymentsOut("t1", payments, null);
    expect(found.alerts).toEqual([]);
    expect(found.baseline).toBe(true);
    expect(found.cursor).toEqual({ time: new Date("2026-12-03T00:00:00Z"), keys: ["payment:c"] });
  });

  it("alerts on payments newer than the cursor, oldest first, with amount, token, dollars and the new-address fact", () => {
    const found = detectPaymentsOut("t1", payments, { time: new Date("2026-12-01T12:00:00Z"), keys: [] });
    expect(found.alerts.map((a) => a.dedupeKey)).toEqual(["t1:payment:b", "t1:payment:c"]);
    expect(found.alerts[1]).toMatchObject({
      kind: "payment_out",
      title: "4,000 USDC went to 7Gk2…9vQp.",
      source: "CoinGecko · wallet transfers",
      facts: { amount: "4,000", token: "USDC", amountUsd: "$4,000", firstToAddress: true, windowDays: 30 },
    });
    expect(found.cursor.keys).toEqual(["payment:c"]);
    expect(found.baseline).toBe(false);
  });

  it("alerts on nothing when nothing is newer, and keeps the cursor", () => {
    const cursor = { time: new Date("2026-12-03T00:00:00Z"), keys: ["payment:c"] };
    const found = detectPaymentsOut("t1", payments, cursor);
    expect(found.alerts).toEqual([]);
    expect(found.cursor).toEqual(cursor);
  });

  it("treats a baseline taken on an empty window as 'everything since is new'", () => {
    const found = detectPaymentsOut("t1", payments, { time: null, keys: [] });
    expect(found.alerts).toHaveLength(3);
  });

  it("keeps an empty baseline marked as taken", () => {
    expect(detectPaymentsOut("t1", [], null).cursor).toEqual({ time: null, keys: [] });
  });

  it("makes no claim about a new address when the window was cut short, and shows an unpriced token as such", () => {
    const [alert] = detectPaymentsOut("t1", [pay("x", "2026-12-04T00:00:00Z", { firstToAddress: null, valueUsd: null, symbol: null, tokenAddress: "So11111111111111111111111111111111111111112" })], {
      time: new Date("2026-12-03T00:00:00Z"),
      keys: ["payment:c"],
    }).alerts;
    expect(alert.facts).toMatchObject({ firstToAddress: null, amountUsd: null, token: "So11…1112" });
  });

  it("keys on the transfer, not the transaction: two transfers in one transaction are two alerts", () => {
    const two = [pay("t1_0", "2026-12-04T00:00:00Z", { txHash: "same" }), pay("t1_1", "2026-12-04T00:00:00Z", { txHash: "same" })];
    const found = detectPaymentsOut("t1", two, { time: new Date("2026-12-03T00:00:00Z"), keys: ["payment:c"] });
    expect(new Set(found.alerts.map((a) => a.dedupeKey)).size).toBe(2);
  });

  const flood = (n: number) => Array.from({ length: n }, (_, i) => pay(`p${i}`, new Date(Date.UTC(2026, 11, 2, i)).toISOString()));
  const OLD = { time: new Date("2026-12-01T00:00:00Z"), keys: ["payment:old"] };

  it("alerts on the oldest payments first when a tick finds a flood, and moves the cursor only through the last one alerted", () => {
    const found = detectPaymentsOut("t1", flood(MAX_PAYMENT_ALERTS_PER_TICK + 1), OLD);
    expect(found.alerts).toHaveLength(MAX_PAYMENT_ALERTS_PER_TICK);
    expect(found.deferred).toBe(1);
    expect(found.alerts.map((a) => a.dedupeKey)).toEqual(Array.from({ length: MAX_PAYMENT_ALERTS_PER_TICK }, (_, i) => `t1:payment:p${i}`));
    const last = MAX_PAYMENT_ALERTS_PER_TICK - 1;
    expect(found.cursor).toEqual({ time: new Date(Date.UTC(2026, 11, 2, last)), keys: [`payment:p${last}`] });
  });

  it("alerts on the payment left over by a flood on the next tick, and loses none", () => {
    const eleven = flood(MAX_PAYMENT_ALERTS_PER_TICK + 1);
    const first = detectPaymentsOut("t1", eleven, OLD);
    const second = detectPaymentsOut("t1", eleven, first.cursor);
    expect(second.alerts.map((a) => a.dedupeKey)).toEqual([`t1:payment:p${MAX_PAYMENT_ALERTS_PER_TICK}`]);
    expect(second.deferred).toBe(0);
    const keys = [...first.alerts, ...second.alerts].map((a) => a.dedupeKey);
    expect(new Set(keys).size).toBe(MAX_PAYMENT_ALERTS_PER_TICK + 1);
    expect(detectPaymentsOut("t1", eleven, second.cursor).alerts).toEqual([]);
  });

  it("alerts on a transfer indexed late with the same timestamp as the cursor, and not on the ones already seen", () => {
    const at = "2026-12-03T00:00:00Z";
    const baseline = detectPaymentsOut("t1", [pay("a", at), pay("b", "2026-12-02T00:00:00Z")], null);
    expect(baseline.cursor).toEqual({ time: new Date(at), keys: ["payment:a"] });
    const later = detectPaymentsOut("t1", [pay("late", at), pay("a", at), pay("b", "2026-12-02T00:00:00Z")], baseline.cursor);
    expect(later.alerts.map((a) => a.dedupeKey)).toEqual(["t1:payment:late"]);
    expect(later.cursor).toEqual({ time: new Date(at), keys: ["payment:a", "payment:late"] });
    expect(detectPaymentsOut("t1", [pay("late", at), pay("a", at)], later.cursor).alerts).toEqual([]);
  });

  it("keeps the keys at the cursor time when a flood ends in the middle of one timestamp", () => {
    const same = ["a", "b", "c"].map((id) => pay(id, "2026-12-02T00:00:00Z"));
    const found = detectPaymentsOut("t1", [...same, ...flood(0)], OLD);
    expect(found.cursor).toEqual({ time: new Date("2026-12-02T00:00:00Z"), keys: ["payment:a", "payment:b", "payment:c"] });
  });
});
