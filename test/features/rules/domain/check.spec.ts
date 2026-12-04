import { describe, expect, it } from "vitest";

import { allOf, metric, needsHistory, parseCheck, payments } from "@/features/rules/domain/check";
import { checkFamilies, describeCheck } from "@/features/rules/domain/describe";

const raw = (terms: unknown[], mode = "all") => ({ version: 1, mode, terms });

describe("parseCheck", () => {
  it("accepts a metric check and normalises tickers", () => {
    const parsed = parseCheck(raw([{ type: "metric", signal: "coin_change", coin: "sol", window: "24h", op: ">", threshold: -15 }]));
    expect(parsed).toEqual({ ok: true, check: allOf(metric({ signal: "coin_change", coin: "SOL", window: "24h", op: ">", threshold: -15 })) });
  });

  it('keeps "any" lower case and upper-cases payment tokens', () => {
    const parsed = parseCheck(
      raw([
        { type: "metric", signal: "coin_share", coin: "ANY", op: "<=", threshold: 40 },
        { type: "payments", where: [{ field: "token", op: "=", value: "usdc" }] },
      ]),
    );
    expect(parsed.ok && parsed.check.terms).toEqual([
      metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 }),
      payments({ field: "token", op: "=", value: "USDC" }),
    ]);
  });

  it.each([
    ["an unknown signal", [{ type: "metric", signal: "whale_flow", op: ">", threshold: 1 }]],
    ["a coin signal with no coin", [{ type: "metric", signal: "coin_share", op: "<", threshold: 40 }]],
    ["a coin on a treasury-wide signal", [{ type: "metric", signal: "stable_share", coin: "SOL", op: ">=", threshold: 30 }]],
    ["a change with no window", [{ type: "metric", signal: "total_change", op: ">", threshold: -10 }]],
    ["a window on a share", [{ type: "metric", signal: "stable_share", window: "7d", op: ">=", threshold: 30 }]],
    ["an unknown window", [{ type: "metric", signal: "total_change", window: "1h", op: ">", threshold: -10 }]],
    ["= on a metric", [{ type: "metric", signal: "stable_share", op: "=", threshold: 30 }]],
    ["a string amount", [{ type: "payments", where: [{ field: "amount_usd", op: ">", value: "2000" }] }]],
    ["> on a yes/no field", [{ type: "payments", where: [{ field: "to_new_address", op: ">", value: true }] }]],
    ["no conditions", [{ type: "payments", where: [] }]],
    ["no terms", []],
    ["five terms", Array(5).fill({ type: "metric", signal: "stable_share", op: ">=", threshold: 30 })],
  ])("rejects %s, saying where", (_, terms) => {
    const parsed = parseCheck(raw(terms));
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error).toMatch(/\S+: \S/);
  });

  it("rejects another version (stored checks are versioned)", () => {
    expect(parseCheck({ ...raw([{ type: "metric", signal: "stable_share", op: ">=", threshold: 30 }]), version: 2 }).ok).toBe(false);
  });
});

describe("needsHistory", () => {
  it("only 7-day windows read the price history", () => {
    expect(needsHistory(allOf(metric({ signal: "total_change", window: "7d", op: ">", threshold: -10 })))).toBe(true);
    expect(needsHistory(allOf(metric({ signal: "coin_change", coin: "any", window: "24h", op: ">", threshold: -15 })))).toBe(false);
  });
});

describe("describeCheck: the 'I'll check' line comes from the check alone", () => {
  it.each([
    [allOf(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 })), "every coin's share of the treasury stays at or below 40%"],
    [allOf(metric({ signal: "coin_change", coin: "SOL", window: "24h", op: ">", threshold: -15 })), "SOL's 24h price change stays above −15%"],
    [allOf(metric({ signal: "stable_share", op: ">=", threshold: 30 })), "the stablecoin share of the treasury stays at or above 30%"],
    [allOf(metric({ signal: "total_change", window: "7d", op: ">", threshold: -10 })), "the treasury's 7-day value change stays above −10%"],
    [allOf(metric({ signal: "total_value_usd", op: ">=", threshold: 250_000 })), "the treasury's total value stays at or above $250,000"],
    [
      allOf(payments({ field: "amount_usd", op: ">", value: 2000 }, { field: "to_new_address", op: "=", value: true })),
      "no payment out in the last 24h is over $2,000 and goes to a new address",
    ],
    [
      { ...allOf(metric({ signal: "stable_share", op: ">=", threshold: 30 }), metric({ signal: "stable_value_usd", op: ">=", threshold: 50_000 })), mode: "any" as const },
      "the stablecoin share of the treasury stays at or above 30%, or the value held in stablecoins stays at or above $50,000",
    ],
  ])("%#: %s", (check, line) => {
    expect(describeCheck(check)).toBe(`I'll check that ${line}.`);
  });

  it("families follow the registry order", () => {
    const check = allOf(payments({ field: "amount_usd", op: ">", value: 1 }), metric({ signal: "stable_share", op: ">=", threshold: 30 }));
    expect(checkFamilies(check)).toEqual(["Stablecoins", "Payments"]);
  });
});

describe("onBreak: a rule's optional swap action (check version 1, user 2026-12-04)", () => {
  const JUP = { symbol: "jup", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6 };
  const drop = { type: "metric", signal: "coin_change", coin: "SOL", window: "24h", op: ">", threshold: -10 };
  const withAction = (onBreak: unknown) => ({ ...raw([drop]), onBreak });

  it("parses a swap of a percent or a number of tokens, tickers upper case", () => {
    const parsed = parseCheck(withAction({ kind: "swap", from: "sol", to: JUP, amount: { percent: 50 } }));
    expect(parsed.ok && parsed.check.onBreak).toEqual({ kind: "swap", from: "SOL", to: { ...JUP, symbol: "JUP" }, amount: { percent: 50 } });
    expect(parseCheck(withAction({ kind: "swap", from: "SOL", to: JUP, amount: { units: "1.5" } })).ok).toBe(true);
  });

  it("a check without one is unchanged (rules saved before stay valid)", () => {
    const parsed = parseCheck(raw([drop]));
    expect(parsed.ok && "onBreak" in parsed.check).toBe(false);
  });

  it.each([
    ["any kind but swap", { kind: "send", from: "SOL", to: JUP, amount: { percent: 50 } }],
    ["over 100%", { kind: "swap", from: "SOL", to: JUP, amount: { percent: 150 } }],
    ["zero tokens", { kind: "swap", from: "SOL", to: JUP, amount: { units: "0" } }],
    ["both amounts", { kind: "swap", from: "SOL", to: JUP, amount: { percent: 5, units: "1" } }],
    ["a mint that is not a Solana address", { kind: "swap", from: "SOL", to: { ...JUP, mint: "0xabc" }, amount: { percent: 5 } }],
  ])("refuses %s", (_label, onBreak) => {
    expect(parseCheck(withAction(onBreak)).ok).toBe(false);
  });

  it("the 'I'll check' line says the action, from the check alone", () => {
    const parsed = parseCheck(withAction({ kind: "swap", from: "SOL", to: JUP, amount: { percent: 50 } }));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(describeCheck(parsed.check)).toBe("I'll check that SOL's 24h price change stays above −10%. If it breaks: Thresh drafts a vote to swap 50% of SOL into JUP.");
    const units = parseCheck(withAction({ kind: "swap", from: "SOL", to: JUP, amount: { units: "2" } }));
    expect(units.ok && describeCheck(units.check)).toMatch(/If it breaks: Thresh drafts a vote to swap 2 SOL into JUP\.$/);
  });
});
