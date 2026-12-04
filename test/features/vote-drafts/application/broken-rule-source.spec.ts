import { describe, expect, it } from "vitest";

import type { Rule } from "@/features/rules/domain/rule";
import { brokenRuleInput } from "@/features/vote-drafts/application/broken-rule-source";

import { coin, snapshot } from "../../rules/domain/snapshot-builder";

const JUP = { symbol: "JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6 };
const stored = (text: string, check: unknown) => ({ id: "r-1", text, enabled: true, check }) as unknown as Rule;
const metric = (term: Record<string, unknown>) => ({ type: "metric", ...term });

describe("brokenRuleInput", () => {
  it("a broken stablecoin minimum carries its share and minimum (mainnet sizing)", () => {
    const rule = stored("Keep at least 30% in stablecoins", { version: 1, mode: "all", terms: [metric({ signal: "stable_share", op: ">=", threshold: 30 })] });
    const result = brokenRuleInput(rule, snapshot({ coins: [coin({ symbol: "SOL", sharePct: 80 }), coin({ symbol: "USDC", sharePct: 20, stable: true })] }));
    expect(result).toMatchObject({ ok: true, input: { ruleId: "r-1", shareCap: null, stableFloor: { sharePct: 20, minPct: 30 }, onBreak: null } });
  });

  it("a rule's own action is passed on as is", () => {
    const onBreak = { kind: "swap", from: "SOL", to: JUP, amount: { percent: 50 } };
    const rule = stored("if SOL drops 10% in a day swap 50% of SOL into JUP", {
      version: 1,
      mode: "all",
      terms: [metric({ signal: "coin_change", coin: "SOL", window: "24h", op: ">", threshold: -10 })],
      onBreak,
    });
    const result = brokenRuleInput(rule, snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100, change24hPct: -12 })] }));
    expect(result).toMatchObject({ ok: true, input: { shareCap: null, stableFloor: null, onBreak } });
  });

  it("a stablecoin minimum that holds gets no vote", () => {
    const rule = stored("Keep at least 30% in stablecoins", { version: 1, mode: "all", terms: [metric({ signal: "stable_share", op: ">=", threshold: 30 })] });
    expect(brokenRuleInput(rule, snapshot({ coins: [coin({ symbol: "SOL", sharePct: 60 }), coin({ symbol: "USDC", sharePct: 40, stable: true })] })).ok).toBe(false);
  });
});
