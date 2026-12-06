import { describe, expect, it } from "vitest";

import { chooseChangeRuleLine, chooseVoteRuleLine, pickedRuleLine } from "@/features/telegram/domain/copy";
import { actionFor, allLabel, choiceKindOf, parsePickAllData, parsePickRuleData, pickAllData, pickRuleData, ruleChoiceButtons, ruleChoiceText, ruleListText } from "@/features/telegram/domain/rule-choice";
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

  it("a vote gets a numbered button per rule plus Both (two rules) or All N (three or more), all in one row", () => {
    const two = ruleChoiceButtons(ID, "vote", [{ id: "a", text: "Keep SOL under 40%" }, { id: "b", text: "Keep 30% in stablecoins" }]);
    expect(two.map((b) => b.label)).toEqual(["1", "2", "Both"]);
    expect(two.map((b) => b.row)).toEqual([0, 0, 0]);
    expect(two.at(-1)?.data).toBe(pickAllData(ID));
    const three = ruleChoiceButtons(ID, "vote", [{ id: "a", text: "one" }, { id: "b", text: "two" }, { id: "c", text: "three" }]);
    expect(three.at(-1)?.label).toBe("All 3");
    expect(allLabel(2)).toBe("Both");
  });

  it("pause, resume and delete get numbered buttons and never an All button", () => {
    for (const action of ["pause", "resume", "delete"] as const) {
      const buttons = ruleChoiceButtons(ID, action, [{ id: "a", text: "one" }, { id: "b", text: "two" }]);
      expect(buttons.map((b) => b.label)).toEqual(["1", "2"]);
    }
  });

  it("more than four rules wrap to rows of four, with Both / All N on its own last row", () => {
    const five = ruleChoiceButtons(ID, "vote", Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, text: `rule ${i}` })));
    expect(five.map((b) => b.label)).toEqual(["1", "2", "3", "4", "5", "All 5"]);
    expect(five.map((b) => b.row)).toEqual([0, 0, 0, 0, 1, 2]);
    const pause = ruleChoiceButtons(ID, "pause", Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, text: `rule ${i}` })));
    expect(pause.map((b) => b.row)).toEqual([0, 0, 0, 0, 1, 1]);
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

describe("rule choice text (plain text)", () => {
  it("the questions", () => {
    expect(chooseVoteRuleLine(2)).toBe("2 rules are broken. Which one should the vote fix?");
    expect(chooseChangeRuleLine("pause")).toBe("Which rule should I pause?");
    expect(chooseChangeRuleLine("delete")).toBe("Which rule should I delete?");
  });

  it("a vote lists every candidate with its reading; a change lists them without one when unknown", () => {
    const rules = [
      { id: "a", text: "Keep at least 30% in stablecoins", reading: "now 22%" },
      { id: "b", text: "No single coin above 40% of the treasury", reading: "SOL at 78%" },
    ];
    expect(ruleChoiceText("vote", rules)).toBe("2 rules are broken. Which one should the vote fix?\n\n1. Keep at least 30% in stablecoins: now 22%\n2. No single coin above 40% of the treasury: SOL at 78%");
    expect(ruleChoiceText("pause", [{ id: "a", text: "one" }, { id: "b", text: "two", reading: null }])).toBe("Which rule should I pause?\n\n1. one\n2. two");
    expect(ruleListText([{ id: "a", text: "one", reading: "" }])).toBe("1. one");
  });

  it("what the message adds after a tap, numbered as in the list", () => {
    expect(pickedRuleLine("vote", [{ number: 1, text: "Keep SOL under 40%" }])).toBe("Drafting a vote for: 1. Keep SOL under 40%");
    expect(pickedRuleLine("vote", [{ number: 1, text: "a" }, { number: 2, text: "b" }])).toBe("Drafting votes for: 1. a; 2. b");
    expect(pickedRuleLine("pause", [{ number: 1, text: "Keep SOL under 40%" }])).toBe("Pausing: 1. Keep SOL under 40%");
    expect(pickedRuleLine("resume", [{ number: 2, text: "x" }])).toBe("Resuming: 2. x");
    expect(pickedRuleLine("delete", [{ number: 1, text: "x" }])).toBe("Deleting: 1. x");
    expect(pickedRuleLine("delete", [{ number: 1, text: "y".repeat(200) }])).toHaveLength("Deleting: 1. ".length + 120);
  });
});
