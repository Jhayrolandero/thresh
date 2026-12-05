import { describe, expect, it } from "vitest";

import type { SavedTurn } from "@/features/agent/domain/side-chat";
import { isRetryableOutcome } from "@/features/agent/domain/onboarding";
import { settleNote } from "@/features/agent/domain/queued-note";
import { answerOf, queuePhase, toRequestMessages, turnFromSaved, type ChatTurnState } from "@/features/agent/presentation/chat-turn";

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

describe("turnFromSaved", () => {
  const saved = (partial: Partial<SavedTurn>): SavedTurn => ({
    id: "m1",
    text: "what does it hold?",
    answer: "Three coins.",
    state: "done",
    steps: [{ id: "s1", tool: "get_holdings", label: "Reading the balances", status: "done", by: "agent", ms: 400 }],
    outcome: { result: null, agent: "answered", reply: "Three coins." },
    votes: [],
    durationMs: 2300,
    askedAt: 10_000,
    answeredAt: 12_500,
    replaces: null,
    ...partial,
  });

  it("a done turn comes back with its steps, its answer and the time Thresh worked", () => {
    expect(turnFromSaved(saved({ id: "q-1" })).questionId).toBe("q-1");
    const state = turnFromSaved(saved({}));
    expect(state).toMatchObject({ id: "m1", phase: "done", streamed: "Three coins.", startedAt: 10_000, finishedAt: 12_300 });
    expect(state.steps).toHaveLength(1);
    expect(answerOf(state)).toBe("Three coins.");
    expect(state.interrupted).toBeUndefined();
  });

  it("a failed turn shows as an error", () => {
    expect(turnFromSaved(saved({ state: "failed", answer: "", outcome: null }))).toMatchObject({ phase: "error", outcome: null });
  });

  it("a failed turn that kept its outcome (undecided, offline) reads as it did live: the answer in an error card, ready to retry", () => {
    const outcome = { result: null, agent: "answered" as const, undecidedLine: "Couldn't check that address." };
    const state = turnFromSaved(saved({ state: "failed", answer: outcome.undecidedLine, outcome }));
    expect(state).toMatchObject({ phase: "done", outcome });
    expect(answerOf(state)).toBe(outcome.undecidedLine);
    expect(isRetryableOutcome(state.outcome)).toBe(true);
    expect(state.interrupted).toBeUndefined();
  });

  it("a question with no answer shows as an interrupted error, ready to retry", () => {
    const state = turnFromSaved(saved({ state: "interrupted", answer: "", steps: [], outcome: null, durationMs: null, answeredAt: null }));
    expect(state).toMatchObject({ phase: "error", interrupted: true, steps: [], startedAt: 10_000, finishedAt: 10_000 });
  });

  it("keeps the drafted votes so their cards come back", () => {
    const vote = { status: "drafted" as const, draft: { signature: "sig" } as never };
    expect(turnFromSaved(saved({ votes: [vote] })).votes).toEqual([vote]);
    expect(turnFromSaved(saved({})).votes).toBeUndefined();
  });
});

describe("queuePhase (when a queued note may go out)", () => {
  const good = { result: null, agent: "answered" as const, reply: "Fine." };
  const offline = { result: null, agent: "offline" as const, reply: "Thresh is offline." };
  const undecided = { result: null, agent: "answered" as const, undecidedLine: "I couldn't decide." };

  it("is done only for a good answer", () => {
    expect(queuePhase({ phase: "done", outcome: good })).toBe("done");
    expect(queuePhase({ phase: "running", outcome: null })).toBe("running");
  });

  it("an offline or undecided outcome counts as an error, so a queued note waits (and Retry stays)", () => {
    expect(queuePhase({ phase: "done", outcome: offline })).toBe("error");
    expect(queuePhase({ phase: "done", outcome: undecided })).toBe("error");
    expect(queuePhase({ phase: "error", outcome: null })).toBe("error");
  });

  it("is null with no turn", () => {
    expect(queuePhase(undefined)).toBeNull();
  });

  it("a note queued behind a turn that ended offline is not sent, and is sent after a good one", () => {
    expect(settleNote({ text: "next", mentions: [] }, "running", queuePhase({ phase: "done", outcome: offline }))).toEqual({ queued: { text: "next", mentions: [] }, send: null });
    expect(settleNote({ text: "next", mentions: [] }, "running", queuePhase({ phase: "done", outcome: good }))).toEqual({ queued: null, send: { text: "next", mentions: [] } });
  });
});
