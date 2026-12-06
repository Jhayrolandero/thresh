import { describe, expect, it } from "vitest";

import { chooseChangeRuleLine, chooseVoteRuleLine, pickedRuleLine } from "@/features/telegram/domain/copy";
import { actionFor, allLabel, choiceKindOf, parsePickAllData, parsePickRuleData, pickAllData, pickRuleData, ruleChoiceButtons } from "@/features/telegram/domain/rule-choice";
import { parsePickData } from "@/features/telegram/domain/treasury-choice";
import { parseCallbackData } from "@/features/telegram/domain/pending-action";

const ID = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";

describe("rule choice buttons", () => {
  it("callback data round-trips, fits Telegram's 64 bytes, and is not mistaken for another button", () => {
    expect(parsePickRuleData(pickRuleData(ID, 3))).toEqual({ choiceId: ID, position: 3 });
    expect(parsePickAllData(pickAllData(ID))).toEqual({ choiceId: ID });
    expect(Buffer.byteLength(pickRuleData(ID, 5))).toBeLessThanOrEqual(64);
    expect(Buffer.byteLength(pickAllData(ID))).toBeLessThanOrEqual(64);
    expect(parsePickRuleData(pickAllData(ID))).toBeNull();
    expect(parsePickAllData(pickRuleData(ID, 0))).toBeNull();
    expect(parsePickData(pickRuleData(ID, 0))).toBeNull();
    expect(parseCallbackData(pickRuleData(ID, 0))).toBeNull();
    expect(parsePickRuleData("rc:not-a-uuid:1")).toBeNull();
  });

  it("a vote gets one button per rule plus Both (two rules) or All N (three or more)", () => {
    const two = ruleChoiceButtons(ID, "vote", [{ id: "a", text: "Keep SOL under 40%" }, { id: "b", text: "Keep 30% in stablecoins" }]);
    expect(two.map((b) => b.label)).toEqual(["Keep SOL under 40%", "Keep 30% in stablecoins", "Both"]);
    expect(two.at(-1)?.data).toBe(pickAllData(ID));
    const three = ruleChoiceButtons(ID, "vote", [{ id: "a", text: "one" }, { id: "b", text: "two" }, { id: "c", text: "three" }]);
    expect(three.at(-1)?.label).toBe("All 3");
    expect(allLabel(2)).toBe("Both");
  });

  it("pause, resume and delete never get an All button", () => {
    for (const action of ["pause", "resume", "delete"] as const) {
      const buttons = ruleChoiceButtons(ID, action, [{ id: "a", text: "one" }, { id: "b", text: "two" }]);
      expect(buttons.map((b) => b.label)).toEqual(["one", "two"]);
    }
  });

  it("long rules are cut to 30 characters with an ellipsis; rules that would read the same are numbered", () => {
    const long = ruleChoiceButtons(ID, "pause", [{ id: "a", text: "Keep at least 30% of the treasury in stablecoins" }, { id: "b", text: "short" }]);
    expect(long[0].label).toHaveLength(30);
    expect(long[0].label.endsWith("…")).toBe(true);
    const same = ruleChoiceButtons(ID, "pause", [{ id: "a", text: "Keep at least 30% of the treasury in stablecoins" }, { id: "b", text: "Keep at least 30% of the treasury in volatile coins" }]);
    expect(same.map((b) => b.label.slice(0, 3))).toEqual(["1. ", "2. "]);
    for (const b of same) expect(b.label.length).toBeLessThanOrEqual(30);
  });

  it("makes the same proposal as if the member had named the rule", () => {
    const rule = { id: "r1", text: "Keep SOL under 40%" };
    expect(actionFor("vote", rule, "devnet")).toEqual({ kind: "draft_vote", ruleId: "r1", ruleText: rule.text, network: "devnet" });
    expect(actionFor("pause", rule, "devnet")).toEqual({ kind: "set_rule_enabled", ruleId: "r1", ruleText: rule.text, enabled: false });
    expect(actionFor("resume", rule, "devnet")).toEqual({ kind: "set_rule_enabled", ruleId: "r1", ruleText: rule.text, enabled: true });
    expect(actionFor("delete", rule, "devnet")).toEqual({ kind: "delete_rule", ruleId: "r1", ruleText: rule.text });
    expect(choiceKindOf("vote")).toBe("vote_rule");
    expect(choiceKindOf("delete")).toBe("change_rule");
  });
});

describe("rule choice copy (plain text)", () => {
  it("the questions", () => {
    expect(chooseVoteRuleLine(2)).toBe("2 rules fit. Which one should the vote fix?");
    expect(chooseChangeRuleLine("pause")).toBe("Which rule should I pause?");
    expect(chooseChangeRuleLine("delete")).toBe("Which rule should I delete?");
  });

  it("what the message becomes after a tap", () => {
    expect(pickedRuleLine("vote", ["Keep SOL under 40%"])).toBe("Drafting a vote for: Keep SOL under 40%");
    expect(pickedRuleLine("vote", ["a", "b"])).toBe("Drafting votes for: a; b");
    expect(pickedRuleLine("pause", ["Keep SOL under 40%"])).toBe("Pausing: Keep SOL under 40%");
    expect(pickedRuleLine("resume", ["x"])).toBe("Resuming: x");
    expect(pickedRuleLine("delete", ["x"])).toBe("Deleting: x");
    expect(pickedRuleLine("delete", ["y".repeat(200)])).toHaveLength("Deleting: ".length + 120);
  });
});
