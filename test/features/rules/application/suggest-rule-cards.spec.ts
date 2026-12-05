import { describe, expect, it } from "vitest";

import type { CompileResult } from "@/features/rules/application/compile-rule";
import { suggestRuleCards } from "@/features/rules/application/suggest-rule-cards";
import { allOf, metric, type Check } from "@/features/rules/domain/check";
import { describeCheck } from "@/features/rules/domain/describe";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";

import { coin, snapshot } from "../domain/snapshot-builder";

const fall7d = (coinSymbol: string, n: number) => allOf(metric({ signal: "coin_change", coin: coinSymbol, window: "7d", op: ">", threshold: -n }));
const share = (coinSymbol: string, n: number) => allOf(metric({ signal: "coin_share", coin: coinSymbol, op: "<=", threshold: n }));
const coins = [coin({ symbol: "SOL", sharePct: 60 }), coin({ symbol: "USDC", sharePct: 40, stable: true })];
const NO_HISTORY = snapshot({ coins });
const WITH_HISTORY = snapshot({ coins, history: { change7dPct: -30, coinChange7dPct: { SOL: -30 } } });

function reader() {
  const calls: boolean[] = [];
  const readSnapshot = async ({ needsHistory }: { needsHistory: boolean }): Promise<RuleSnapshot> => {
    calls.push(needsHistory);
    return needsHistory ? WITH_HISTORY : NO_HISTORY;
  };
  return { calls, readSnapshot };
}
const own = (text: string, check: Check): CompileResult => ({ status: "compiled", text, check, preview: describeCheck(check), note: null });
const statuses = (rules: Awaited<ReturnType<typeof suggestRuleCards>>) => {
  if (rules.status !== "ok") throw new Error("expected ok");
  return rules.cards.map((c) => [c.text, c.result?.status]);
};

describe("suggestRuleCards", () => {
  it("reads the history again when a written rule needs it, and checks the cards on it", async () => {
    const { calls, readSnapshot } = reader();
    const writeStarters = async () => [
      { text: "Tell us if SOL falls 25% in a week", check: fall7d("SOL", 25) },
      { text: "Keep SOL at or below 70% of the treasury", check: share("SOL", 70) },
    ];
    const cards = await suggestRuleCards({ proposals: [], readSnapshot, writeStarters });
    expect(calls).toEqual([false, true]);
    expect(statuses(cards)).toEqual([
      ["Tell us if SOL falls 25% in a week", "broken"],
      ["Keep SOL at or below 70% of the treasury", "close"],
    ]);
  });

  it("writes the rules from the holdings read without history", async () => {
    const { readSnapshot } = reader();
    let seen: RuleSnapshot | undefined;
    await suggestRuleCards({
      proposals: [],
      readSnapshot,
      writeStarters: async (s) => {
        seen = s;
        return [];
      },
    });
    expect(seen).toBe(NO_HISTORY);
  });

  it("reads once when no written rule needs history", async () => {
    const { calls, readSnapshot } = reader();
    await suggestRuleCards({ proposals: [], readSnapshot, writeStarters: async () => [{ text: "Keep SOL at or below 70% of the treasury", check: share("SOL", 70) }] });
    expect(calls).toEqual([false]);
  });

  it("reads once, with history, when the member's own rule already needed it", async () => {
    const { calls, readSnapshot } = reader();
    const cards = await suggestRuleCards({
      proposals: [own("Tell us if SOL falls 25% in a week", fall7d("SOL", 25))],
      readSnapshot,
      writeStarters: async () => [{ text: "Tell us if SOL falls 40% in a week", check: fall7d("SOL", 40) }],
    });
    expect(calls).toEqual([true]);
    expect(statuses(cards)[1]![1]).not.toBe("unknown");
  });

  it("hands the member's own checks to the writer, so their rules are not repeated", async () => {
    const { readSnapshot } = reader();
    let given: readonly Check[] = [];
    await suggestRuleCards({
      proposals: [own("Keep SOL at or below 70% of the treasury", share("SOL", 70)), { status: "declined", text: "send money", reason: "no" }],
      readSnapshot,
      writeStarters: async (_s, ownChecks) => {
        given = ownChecks;
        return [];
      },
    });
    expect(given).toEqual([share("SOL", 70)]);
  });
});
