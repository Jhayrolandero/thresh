import { describe, expect, it } from "vitest";

import { NO_TRADE_NOTE, type CompileResult } from "@/features/rules/application/compile-rule";
import { buildOnboardRules } from "@/features/rules/application/onboarding-rules";
import { allOf, metric } from "@/features/rules/domain/check";
import { describeCheck } from "@/features/rules/domain/describe";

import { coin, snapshot } from "../domain/snapshot-builder";

const PYTH_HEAVY = snapshot({
  coins: [
    coin({ symbol: "PYTH", sharePct: 90, change24hPct: 1.2 }),
    coin({ symbol: "SOL", sharePct: 6, change24hPct: -3 }),
    coin({ symbol: "JTO", sharePct: 3, change24hPct: 0.5 }),
    coin({ symbol: "BONK", sharePct: 1, change24hPct: -7 }),
  ],
  payments: [],
});

const compiled = (text: string, check: ReturnType<typeof allOf>, note: string | null = null): CompileResult => ({
  status: "compiled",
  text,
  check,
  preview: describeCheck(check),
  note,
});

describe("buildOnboardRules", () => {
  it("starter cards with a live status, the allocation's top three and the rest", () => {
    const rules = buildOnboardRules(PYTH_HEAVY, []);
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.allocation).toMatchObject({ slices: [{ symbol: "PYTH", sharePct: 90 }, { symbol: "SOL", sharePct: 6 }, { symbol: "JTO", sharePct: 3 }], restCount: 1, restPct: 1, coinCount: 4 });
    expect(rules.cards.map((c) => [c.text, c.addedBy, c.result?.status])).toEqual([
      ["No single coin above 40% of the treasury", "thresh", "broken"],
      ["Keep at least 30% in stablecoins", "thresh", "broken"],
      ["Flag payments to new addresses over $2,500", "thresh", "ok"],
      ["Tell us when a coin drops 15% in a day", "thresh", "ok"],
    ]);
  });

  it("the member's own rules come first, and a starter saying the same is dropped", () => {
    const drop = allOf(metric({ signal: "coin_change", coin: "any", window: "24h", op: ">", threshold: -15 }));
    const rules = buildOnboardRules(PYTH_HEAVY, [compiled("we care about any coin dropping 15% in a day", drop)]);
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards[0]).toMatchObject({ key: "message-0", addedBy: "you", fromMessage: true, check: drop, families: ["Price"] });
    expect(rules.cards.map((c) => c.text)).not.toContain("Tell us when a coin drops 15% in a day");
    expect(rules.cards).toHaveLength(4);
  });

  it("a message rule on a coin the treasury does not hold cannot be ticked, and says why", () => {
    const jup = allOf(metric({ signal: "coin_change", coin: "JUP", window: "24h", op: ">", threshold: -20 }));
    const rules = buildOnboardRules(PYTH_HEAVY, [compiled("if JUP drops 20%", jup)]);
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards[0]).toMatchObject({ check: null, result: null, reason: "This treasury doesn't hold JUP, so there is nothing to check." });
  });

  it("unsupported and declined messages show as cards with their reason; the no-trade note is kept", () => {
    const bonkDrop = allOf(metric({ signal: "coin_change", coin: "BONK", window: "24h", op: ">", threshold: -20 }));
    const rules = buildOnboardRules(PYTH_HEAVY, [
      { status: "unsupported", text: "tell us when whales sell BONK", reason: "Thresh can't see who holds BONK." },
      compiled("sell all BONK if it drops 20%", bonkDrop, NO_TRADE_NOTE),
    ]);
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards[0]).toMatchObject({ check: null, reason: "Thresh can't see who holds BONK.", fromMessage: true });
    expect(rules.cards[1]).toMatchObject({ check: bonkDrop, note: NO_TRADE_NOTE });
  });
});
