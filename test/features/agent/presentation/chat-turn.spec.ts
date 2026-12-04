import { describe, expect, it } from "vitest";

import { answerOf, toRequestMessages, type ChatTurnState } from "@/features/agent/presentation/chat-turn";

function turn(partial: Partial<ChatTurnState>): ChatTurnState {
  return { id: "t1", text: "hi", steps: [], streamed: "", outcome: null, rules: null, phase: "done", startedAt: 0, finishedAt: 1, ...partial };
}

describe("answerOf", () => {
  it("shows what has streamed until the outcome is in", () => {
    expect(answerOf(turn({ streamed: "A wal", outcome: null, phase: "running" }))).toBe("A wal");
  });

  it("the outcome's text is the final word: evidence summary, undecided line or plain reply", () => {
    const summary = { kind: "wallet" as const, summary: "From the checks." };
    expect(answerOf(turn({ streamed: "A token mint.", outcome: { agent: "answered", result: summary } }))).toBe("From the checks.");
    expect(answerOf(turn({ streamed: "x", outcome: { agent: "offline", result: null, undecidedLine: "Try again." } }))).toBe("Try again.");
    expect(answerOf(turn({ streamed: "x", outcome: { agent: "answered", result: null, reply: "Cleaned." } }))).toBe("Cleaned.");
  });
});

describe("toRequestMessages", () => {
  it("sends earlier turns as plain text (what the user read) and the new message last", () => {
    const earlier = [
      turn({ id: "a", text: "what is a multisig?", outcome: { agent: "answered", result: null, reply: "A shared wallet." } }),
      turn({ id: "b", text: "asdsada", phase: "error" }),
    ];
    const messages = toRequestMessages(earlier, "and now?");
    expect(messages.map((m) => [m.role, m.parts])).toEqual([
      ["user", [{ type: "text", text: "what is a multisig?" }]],
      ["assistant", [{ type: "text", text: "A shared wallet." }]],
      ["user", [{ type: "text", text: "asdsada" }]],
      ["user", [{ type: "text", text: "and now?" }]],
    ]);
  });

  it("never sends tool rows or outcomes back", () => {
    const earlier = [turn({ steps: [{ id: "extract", tool: "extract_candidates", label: "x", status: "done", by: "agent" }], outcome: { agent: "answered", result: { kind: "wallet", address: "A", summary: "S" } } })];
    expect(JSON.stringify(toRequestMessages(earlier, "next"))).not.toMatch(/data-|tool|kind|extract/);
  });
});
