import { describe, expect, it } from "vitest";

import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { parseCheck } from "@/features/rules/domain/check";
import { describeCheck } from "@/features/rules/domain/describe";
import { MAX_MESSAGE_CHARS, callbackData, cancelledText, parseCallbackData, proposalText, withOutcome } from "@/features/telegram/domain/pending-action";
import { MAINNET_VOTE_WARNING } from "@/features/vote-drafts/domain/vote-draft";

const ID = "3f2b8c1e-5d4a-4e6b-9c7d-0a1b2c3d4e5f";

describe("callback data", () => {
  it("round-trips an id and a choice, within Telegram's 64 bytes", () => {
    expect(callbackData(ID, "save")).toBe(`ta:${ID}:s`);
    expect(parseCallbackData(callbackData(ID, "save"))).toEqual({ id: ID, choice: "save" });
    expect(parseCallbackData(callbackData(ID, "cancel"))).toEqual({ id: ID, choice: "cancel" });
    expect(Buffer.byteLength(callbackData(ID, "cancel"))).toBeLessThanOrEqual(64);
  });

  it("rejects anything else", () => {
    for (const data of ["", "ta:x:s", `ta:${ID}:x`, `xx:${ID}:s`, `ta:${ID}:s extra`]) expect(parseCallbackData(data)).toBeNull();
  });
});

describe("proposalText", () => {
  const parsed = parseCheck({ version: 1, mode: "all", terms: [{ type: "metric", signal: "stable_share", op: ">=", threshold: 30 }] });
  if (!parsed.ok) throw new Error("fixture check is invalid");
  const text = (action: ProposedAction) => proposalText(action);

  it("a rule shows the member's words and the I'll-check line written from the check", () => {
    expect(text({ kind: "add_rule", text: "keep at least 30% in stablecoins", check: parsed.check, preview: describeCheck(parsed.check), note: null })).toBe(
      `Add this rule?\n"keep at least 30% in stablecoins"\n${describeCheck(parsed.check)}`,
    );
  });

  it("carries the no-trade note when there is one", () => {
    expect(text({ kind: "add_rule", text: "t", check: parsed.check, preview: "I'll check that x.", note: "No trade." })).toMatch(/No trade\.$/);
  });

  it("names pause, resume, delete and rename plainly", () => {
    expect(text({ kind: "set_rule_enabled", ruleId: "r", ruleText: "Keep SOL low", enabled: false })).toBe('Pause this rule?\n"Keep SOL low"');
    expect(text({ kind: "set_rule_enabled", ruleId: "r", ruleText: "Keep SOL low", enabled: true })).toBe('Resume this rule?\n"Keep SOL low"');
    expect(text({ kind: "delete_rule", ruleId: "r", ruleText: "Keep SOL low" })).toBe('Delete this rule?\n"Keep SOL low"');
    expect(text({ kind: "rename", label: "Ops Squad" })).toBe('Rename the treasury to "Ops Squad"?');
  });

  it("a vote says members still approve it, and warns on mainnet only", () => {
    const vote = (network: "mainnet" | "devnet"): ProposedAction => ({ kind: "draft_vote", ruleId: "r", ruleText: "Keep SOL low", network });
    expect(text(vote("devnet"))).toContain("Members still approve it in Squads");
    expect(text(vote("devnet"))).not.toContain(MAINNET_VOTE_WARNING);
    expect(text(vote("mainnet"))).toContain(MAINNET_VOTE_WARNING);
  });
});

describe("withOutcome (the proposal stays, the outcome goes under it)", () => {
  const rename: ProposedAction = { kind: "rename", label: "Ops Squad" };

  it("keeps the proposal's text and puts the outcome on its own line", () => {
    expect(withOutcome(rename, null, cancelledText("@maya"))).toBe('Rename the treasury to "Ops Squad"?\n\nCancelled by @maya');
  });

  it("keeps the treasury heading first", () => {
    expect(withOutcome(rename, "[Studio]", "Cancelled by @maya")).toBe('[Studio]\nRename the treasury to "Ops Squad"?\n\nCancelled by @maya');
  });

  it("cuts the proposal with an ellipsis, never the outcome, to stay within Telegram's limit", () => {
    const long: ProposedAction = { kind: "add_rule", text: "x".repeat(5000), check: { version: 1, mode: "all", terms: [] }, preview: "p", note: null };
    const text = withOutcome(long, "[Studio]", "Saved by @maya\nAdded: a rule");
    expect(text.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
    expect(text.startsWith("[Studio]\nAdd this rule?")).toBe(true);
    expect(text).toContain("…\n\nSaved by @maya\nAdded: a rule");
    expect(text.endsWith("Added: a rule")).toBe(true);
  });

  it("an outcome too long to leave room for the proposal is itself cut to the limit", () => {
    expect(withOutcome(rename, null, "y".repeat(5000))).toHaveLength(MAX_MESSAGE_CHARS);
  });
});
