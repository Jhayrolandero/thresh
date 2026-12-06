import { describe, expect, it } from "vitest";

import { CHANGE_REFUSALS } from "@/features/agent/domain/change-refusals";
import { traceArgs, traceFailure, traceResult } from "@/features/agent/domain/tool-trace";

const LISTED = new Set(["rule-a", "rule-b"]);
const listed = (id: string) => LISTED.has(id);
const LEAK = "https://user:hunter2@rpc.internal.example/?api-key=SECRET";
const clean = (value: unknown) => expect(JSON.stringify(value)).not.toMatch(/hunter2|SECRET|rpc\.internal/);

describe("the tool trace keeps only words we chose", () => {
  it("a tool's error text (a draft failure can carry an RPC url with credentials) becomes a fixed label", () => {
    const entry = traceResult(2, "draft_vote", { ruleId: "rule-a" }, { error: `Drafting failed on mainnet: fetch failed ${LEAK}` }, listed);
    expect(entry).toEqual({ step: 2, tool: "draft_vote", status: "error", detail: "tool error", args: JSON.stringify({ ruleIds: ["rule-a"] }) });
    clean(entry);
  });

  it("a refusal keeps its text only when it is one of our own sentences", () => {
    expect(traceResult(1, "choose_rule", { action: "vote", ruleIds: ["rule-a"] }, { refused: CHANGE_REFUSALS.noneBroken }, listed)).toMatchObject({ status: "refused", detail: CHANGE_REFUSALS.noneBroken });
    const foreign = traceResult(1, "rename", {}, { refused: `Provider said no: ${LEAK}` }, listed);
    expect(foreign).toEqual({ step: 1, tool: "rename", status: "refused", detail: "refused" });
    expect(traceResult(1, "draft_vote", {}, { status: "refused", reason: LEAK }, listed)).toEqual({ step: 1, tool: "draft_vote", status: "refused", detail: "refused", args: JSON.stringify({ ruleIds: [] }) });
    clean(foreign);
  });

  it("a skip keeps no text, and a status is kept only as a lowercase word of ours", () => {
    expect(traceResult(0, "holdings", {}, { skipped: `It is a ${LEAK}` }, listed)).toEqual({ step: 0, tool: "holdings", status: "ok", detail: "skipped" });
    expect(traceResult(0, "change_rule", { ruleId: "rule-a", change: "pause" }, { status: "proposed" }, listed)).toMatchObject({ status: "ok", detail: "proposed" });
    expect(traceResult(0, "x", {}, { status: LEAK }, listed)).toEqual({ step: 0, tool: "x", status: "ok" });
  });

  it("a failed or invalid call has no arguments and only the error's class name, never its message", () => {
    const error = new Error(`bad input ${LEAK}`);
    error.name = "AI_InvalidToolInputError";
    expect(traceFailure(1, "choose_rule", error, true)).toEqual({ step: 1, tool: "choose_rule", status: "invalid", detail: "AI_InvalidToolInputError" });
    const odd = new Error("x");
    odd.name = LEAK;
    expect(traceFailure(1, "choose_rule", odd, false)).toEqual({ step: 1, tool: "choose_rule", status: "error", detail: "Error" });
    expect(traceFailure(1, "choose_rule", LEAK, false)).toEqual({ step: 1, tool: "choose_rule", status: "error", detail: "Error" });
    clean([traceFailure(1, "choose_rule", error, true), traceFailure(1, "choose_rule", odd, false)]);
  });

  it("a tool name the model made up is not echoed", () => {
    expect(traceFailure(1, LEAK, new Error("x"), true)).toMatchObject({ tool: "unknown_tool" });
    expect(traceResult(1, LEAK, {}, {}, listed)).toMatchObject({ tool: "unknown_tool" });
  });

  it("arguments are the action and the rule ids the session listed; any other id is only counted", () => {
    expect(traceArgs("choose_rule", { action: "pause", ruleIds: ["rule-a", LEAK, "rule-b", "rule-a"] }, listed)).toBe(JSON.stringify({ action: "pause", ruleIds: ["rule-a", "rule-b", "rule-a"], unlisted: 1 }));
    expect(traceArgs("change_rule", { ruleId: LEAK, change: LEAK }, listed)).toBe(JSON.stringify({ ruleIds: [], unlisted: 1 }));
    expect(traceArgs("draft_vote", { ruleId: "rule-b" }, listed)).toBe(JSON.stringify({ ruleIds: ["rule-b"] }));
    expect(traceArgs("compile_rule", { text: LEAK }, listed)).toBeUndefined();
    expect(traceArgs("choose_rule", "not an object", listed)).toBeUndefined();
    clean([traceArgs("choose_rule", { action: LEAK, ruleIds: [LEAK] }, listed)]);
  });
});
