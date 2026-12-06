import { describe, expect, it, vi } from "vitest";

import { checkTreasuryRules, countRules, evaluateRules } from "@/features/rules/application/treasury-rules";
import { allOf, metric } from "@/features/rules/domain/check";
import type { Rule } from "@/features/rules/domain/rule";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { coin, snapshot } from "../domain/snapshot-builder";

const SNAPSHOT = snapshot({ coins: [coin({ symbol: "SOL", sharePct: 70, change24hPct: -2 }), coin({ symbol: "USDC", sharePct: 30, stable: true, change24hPct: 0 })] });
const TREASURY: WatchedTreasury = { id: "t1", address: "addr", network: "mainnet", kind: "wallet", multisigAddress: null, label: null, createdAt: new Date(0) };

let n = 0;
const rule = (text: string, check: unknown, enabled = true): Rule => ({ id: `r${++n}`, treasuryId: "t1", text, check, enabled, addedBy: "you", createdAt: new Date(0), armedAt: new Date(0) });

const OK = rule("no coin over 80%", allOf(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 80 })));
const BROKEN = rule("no coin over 40%", allOf(metric({ signal: "coin_share", coin: "any", op: "<=", threshold: 40 })));
const OFF = rule("stables at least 50%", allOf(metric({ signal: "stable_share", op: ">=", threshold: 50 })), false);
const WEEKLY = rule("lose 10% in a week", allOf(metric({ signal: "total_change", window: "7d", op: ">", threshold: -10 })));
const GARBLED = rule("old rule", { version: 9 });

describe("evaluateRules", () => {
  it("most urgent first; off rules last and not checked; an unreadable check is unknown, not ok", () => {
    const rows = evaluateRules([OFF, OK, GARBLED, BROKEN], SNAPSHOT);
    expect(rows.map((r) => [r.text, r.result?.status ?? "off"])).toEqual([
      ["no coin over 40%", "broken"],
      ["no coin over 80%", "close"],
      ["old rule", "unknown"],
      ["stables at least 50%", "off"],
    ]);
    expect(rows[2].preview).toBeNull();
    expect(rows[0].preview).toBe("I'll check that every coin's share of the treasury stays at or below 40%.");
  });

  it("counts by status, with off and all", () => {
    expect(countRules(evaluateRules([OFF, OK, GARBLED, BROKEN], SNAPSHOT))).toEqual({ broken: 1, close: 1, unknown: 1, ok: 0, off: 1, all: 4 });
  });
});

describe("checkTreasuryRules", () => {
  it("reads no data when every rule is off", async () => {
    const load = vi.fn();
    const result = await checkTreasuryRules({ snapshot: load }, TREASURY, [OFF]);
    expect(load).not.toHaveBeenCalled();
    expect(result.checkedAt).toBeNull();
  });

  it("asks for price history only when an enabled rule needs it", async () => {
    const load = vi.fn(async () => SNAPSHOT);
    await checkTreasuryRules({ snapshot: load }, TREASURY, [OK]);
    expect(load).toHaveBeenLastCalledWith(TREASURY, { needsHistory: false });
    await checkTreasuryRules({ snapshot: load }, TREASURY, [OK, WEEKLY]);
    expect(load).toHaveBeenLastCalledWith(TREASURY, { needsHistory: true });
    await checkTreasuryRules({ snapshot: load }, TREASURY, [OK, { ...WEEKLY, enabled: false }]);
    expect(load).toHaveBeenLastCalledWith(TREASURY, { needsHistory: false });
  });
});
