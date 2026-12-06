import { describe, expect, it } from "vitest";

import { NO_TRADE_NOTE, type CompileResult } from "@/features/rules/application/compile-rule";
import { buildOnboardRules } from "@/features/rules/application/onboarding-rules";
import { allOf, metric } from "@/features/rules/domain/check";
import { describeCheck } from "@/features/rules/domain/describe";
import { starterRules } from "@/features/rules/domain/starter-rules";

import { coin, snapshot } from "../domain/snapshot-builder";
import { ALL_STABLE, JITO_LIKE, NO_HOLDINGS, SMALL } from "../domain/starter-snapshots";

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
    const rules = buildOnboardRules(PYTH_HEAVY, [], starterRules(PYTH_HEAVY));
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.allocation).toMatchObject({ slices: [{ symbol: "PYTH", sharePct: 90 }, { symbol: "SOL", sharePct: 6 }, { symbol: "JTO", sharePct: 3 }], restCount: 1, restPct: 1, coinCount: 4 });
    expect(rules.cards.map((c) => [c.text, c.addedBy, c.result?.status])).toEqual([
      ["No single coin above 40% of the treasury", "thresh", "broken"],
      ["Keep at least 30% in stablecoins", "thresh", "broken"],
      ["Tell us if PYTH drops 10% in a day", "thresh", "ok"],
      ["Flag payments to new addresses over $500", "thresh", "ok"],
    ]);
  });

  it("shows the starter rules it is given, not its own pick", () => {
    const given = starterRules(PYTH_HEAVY).slice(2);
    const rules = buildOnboardRules(PYTH_HEAVY, [], given);
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards.map((c) => c.text)).toEqual(given.map((r) => r.text));
  });

  it.each([
    ["Jito-like", JITO_LIKE],
    ["all-stablecoin", ALL_STABLE],
    ["small", SMALL],
    ["no holdings", NO_HOLDINGS],
    ["PYTH-heavy", PYTH_HEAVY],
  ])("every starter card compiles (%s treasury)", (_name, s) => {
    const rules = buildOnboardRules(s, [], starterRules(s));
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards.length).toBeGreaterThan(0);
    for (const card of rules.cards) expect(card).toMatchObject({ addedBy: "thresh", check: expect.anything(), reason: null });
  });

  it("the member's own rules come first, and a starter saying the same is dropped", () => {
    const cap = allOf(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 }));
    const rules = buildOnboardRules(PYTH_HEAVY, [compiled("no coin above 40% please", cap)], starterRules(PYTH_HEAVY));
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards[0]).toMatchObject({ key: "message-0", addedBy: "you", fromMessage: true, check: cap, families: ["Mix"] });
    expect(rules.cards.map((c) => c.text)).not.toContain("No single coin above 40% of the treasury");
    expect(rules.cards).toHaveLength(4);
  });

  it("a message rule on a coin the treasury does not hold cannot be ticked, and says why", () => {
    const jup = allOf(metric({ signal: "coin_change", coin: "JUP", window: "24h", op: ">", threshold: -20 }));
    const rules = buildOnboardRules(PYTH_HEAVY, [compiled("if JUP drops 20%", jup)], starterRules(PYTH_HEAVY));
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards[0]).toMatchObject({ check: null, result: null, reason: "This treasury doesn't hold JUP, so there is nothing to check." });
  });

  it("a message price level is checked on the snapshot's price: kept while short of the level, a card with the reason once past it", () => {
    const text = "tell us if SOL reaches $57";
    const level = compiled(text, allOf(metric({ signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 })));
    const at = (priceUsd: number | null) => snapshot({ coins: [coin({ symbol: "SOL", sharePct: 100, priceUsd })], payments: [] });
    const own = (price: number | null) => {
      const rules = buildOnboardRules(at(price), [level], []);
      if (rules.status !== "ok") throw new Error("expected ok");
      return rules.cards[0];
    };
    expect(own(50)).toMatchObject({ check: expect.anything(), reason: null, result: { status: "close" } });
    expect(own(57.3)).toMatchObject({ check: null, reason: expect.stringContaining("SOL is already $57.30, above $57") });
    expect(own(null)).toMatchObject({ check: null, reason: expect.stringContaining("can't read SOL's current price") });
  });

  it("unsupported and declined messages show as cards with their reason; the no-trade note is kept", () => {
    const bonkDrop = allOf(metric({ signal: "coin_change", coin: "BONK", window: "24h", op: ">", threshold: -20 }));
    const rules = buildOnboardRules(PYTH_HEAVY, [
      { status: "unsupported", text: "tell us when whales sell BONK", reason: "Thresh can't see who holds BONK." },
      compiled("sell all BONK if it drops 20%", bonkDrop, NO_TRADE_NOTE),
    ], starterRules(PYTH_HEAVY));
    if (rules.status !== "ok") throw new Error("expected ok");
    expect(rules.cards[0]).toMatchObject({ check: null, reason: "Thresh can't see who holds BONK.", fromMessage: true });
    expect(rules.cards[1]).toMatchObject({ check: bonkDrop, note: NO_TRADE_NOTE });
  });
});
