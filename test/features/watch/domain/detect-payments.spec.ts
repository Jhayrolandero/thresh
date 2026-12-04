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
    expect(found.cursor).toEqual({ time: new Date("2026-12-03T00:00:00Z"), key: "payment:c" });
  });

  it("alerts on payments newer than the cursor, oldest first, with amount, token, dollars and the new-address fact", () => {
    const found = detectPaymentsOut("t1", payments, { time: new Date("2026-12-01T12:00:00Z"), key: "payment:a" });
    expect(found.alerts.map((a) => a.dedupeKey)).toEqual(["t1:payment:b", "t1:payment:c"]);
    expect(found.alerts[1]).toMatchObject({
      kind: "payment_out",
      title: "4,000 USDC went to 7Gk2…9vQp.",
      source: "CoinGecko · wallet transfers",
      facts: { amount: "4,000", token: "USDC", amountUsd: "$4,000", firstToAddress: true, windowDays: 30 },
    });
    expect(found.cursor.key).toBe("payment:c");
    expect(found.baseline).toBe(false);
  });

  it("alerts on nothing when nothing is newer, and keeps the cursor", () => {
    const cursor = { time: new Date("2026-12-03T00:00:00Z"), key: "payment:c" };
    const found = detectPaymentsOut("t1", payments, cursor);
    expect(found.alerts).toEqual([]);
    expect(found.cursor).toEqual(cursor);
  });

  it("treats a baseline taken on an empty window as 'everything since is new'", () => {
    const found = detectPaymentsOut("t1", payments, { time: null, key: "none" });
    expect(found.alerts).toHaveLength(3);
  });

  it("keeps an empty baseline marked as taken", () => {
    expect(detectPaymentsOut("t1", [], null).cursor).toEqual({ time: null, key: "none" });
  });

  it("makes no claim about a new address when the window was cut short, and shows an unpriced token as such", () => {
    const [alert] = detectPaymentsOut("t1", [pay("x", "2026-12-04T00:00:00Z", { firstToAddress: null, valueUsd: null, symbol: null, tokenAddress: "So11111111111111111111111111111111111111112" })], {
      time: new Date("2026-12-03T00:00:00Z"),
      key: "payment:c",
    }).alerts;
    expect(alert.facts).toMatchObject({ firstToAddress: null, amountUsd: null, token: "So11…1112" });
  });

  it("keys on the transfer, not the transaction: two transfers in one transaction are two alerts", () => {
    const two = [pay("t1_0", "2026-12-04T00:00:00Z", { txHash: "same" }), pay("t1_1", "2026-12-04T00:00:00Z", { txHash: "same" })];
    const found = detectPaymentsOut("t1", two, { time: new Date("2026-12-03T00:00:00Z"), key: "payment:c" });
    expect(new Set(found.alerts.map((a) => a.dedupeKey)).size).toBe(2);
  });

  it("alerts on the newest payments only when a tick finds a flood, and counts the rest", () => {
    const many = Array.from({ length: MAX_PAYMENT_ALERTS_PER_TICK + 3 }, (_, i) => pay(`p${i}`, new Date(Date.UTC(2026, 11, 2, i)).toISOString()));
    const found = detectPaymentsOut("t1", many, { time: new Date("2026-12-01T00:00:00Z"), key: "payment:old" });
    expect(found.alerts).toHaveLength(MAX_PAYMENT_ALERTS_PER_TICK);
    expect(found.skipped).toBe(3);
    expect(found.alerts.at(-1)?.dedupeKey).toBe(`t1:payment:p${MAX_PAYMENT_ALERTS_PER_TICK + 2}`);
  });
});
