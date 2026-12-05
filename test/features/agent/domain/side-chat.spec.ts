import { describe, expect, it } from "vitest";

import { MAX_CHAT_TEXT, MAX_HISTORY_TURNS } from "@/features/agent/domain/chat-history";
import { isRetryableOutcome, type OnboardOutcome } from "@/features/agent/domain/onboarding";
import { PAGE_PROMPTS, focusTurn, historyOf, pageOfPath, readTurns, retriedTurn, type SavedMessage } from "@/features/agent/domain/side-chat";

const ADDRESS = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";
let n = 0;
const at = () => new Date(Date.UTC(2026, 11, 5, 10, 0, (n += 1)));
const user = (text: string, replacesQuestionId: string | null = null): SavedMessage => ({ id: `u${n + 1}`, role: "user", replyTo: null, replacesQuestionId, text, steps: [], outcome: null, votes: [], durationMs: null, status: "done", createdAt: at() });
/** Thresh's answer to a question: it names the question it answers. */
const reply = (question: SavedMessage, text: string, status: "done" | "failed" = "done"): SavedMessage => ({
  id: `t${n + 1}`,
  role: "thresh",
  replyTo: question.id,
  replacesQuestionId: null,
  text,
  steps: [{ id: "s1", tool: "get_holdings", label: "Reading the balances", status: "done", by: "agent", ms: 400 }],
  outcome: status === "done" ? { result: null, agent: "answered", reply: text } : null,
  votes: [],
  durationMs: 2300,
  status,
  createdAt: at(),
});

describe("pageOfPath", () => {
  it("names the treasury page from the pathname", () => {
    expect(pageOfPath(`/t/${ADDRESS}`)).toBe("dashboard");
    expect(pageOfPath(`/t/${ADDRESS}/rules`)).toBe("rules");
    expect(pageOfPath(`/t/${ADDRESS}/alerts`)).toBe("alerts");
    expect(pageOfPath(`/t/${ADDRESS}/something-else`)).toBe("dashboard");
  });
});

describe("focusTurn", () => {
  it("is a user turn naming the page, the address and the network", () => {
    expect(focusTurn({ address: ADDRESS, network: "devnet", page: "rules" })).toEqual({
      role: "user",
      text: `I'm on the Rules page of the treasury ${ADDRESS} (devnet).`,
    });
  });
});

describe("PAGE_PROMPTS", () => {
  it("has chips for every page, each with a prompt to edit and send", () => {
    for (const prompts of Object.values(PAGE_PROMPTS)) {
      expect(prompts.length).toBeGreaterThan(0);
      for (const chip of prompts) expect(chip.prompt.length).toBeGreaterThan(10);
    }
  });
});

describe("readTurns and a regenerate's link", () => {
  it("leaves out a question that a later one replaces; the replacement carries the link", () => {
    const old = user("what does it hold?");
    const oldAnswer = reply(old, "Old answer.");
    const next = user("what does it hold?", old.id);
    const turns = readTurns([old, oldAnswer, next, reply(next, "New answer.")]);
    expect(turns.map((t) => [t.id, t.answer, t.replaces])).toEqual([[next.id, "New answer.", old.id]]);
  });

  it("a replacement with no answer yet (or a failed one) is the only turn shown, still carrying the link", () => {
    const old = user("q");
    const next = user("q", old.id);
    expect(readTurns([old, reply(old, "Old."), next]).map((t) => [t.id, t.state, t.replaces])).toEqual([[next.id, "interrupted", old.id]]);
    expect(readTurns([old, reply(old, "Old."), next, reply(next, "", "failed")]).map((t) => [t.id, t.state, t.replaces])).toEqual([[next.id, "failed", old.id]]);
  });

  it("a thread with no link reads as before: every question is a turn, with no link", () => {
    const q = user("q");
    expect(readTurns([q, reply(q, "A.")]).map((t) => t.replaces)).toEqual([null]);
  });
});

describe("readTurns", () => {
  it("pairs each question with the answer that replies to it", () => {
    const q1 = user("what does it hold?");
    const q2 = user("and now?");
    const turns = readTurns([q1, reply(q1, "Three coins."), q2, reply(q2, "Still three.")]);
    expect(turns.map((t) => [t.text, t.answer, t.state])).toEqual([
      ["what does it hold?", "Three coins.", "done"],
      ["and now?", "Still three.", "done"],
    ]);
    expect(turns[0]).toMatchObject({ durationMs: 2300, steps: [{ id: "s1" }] });
    expect(turns[0].answeredAt).toBeGreaterThan(turns[0].askedAt);
  });

  it("turns that ran at once keep their own answers: A's answer is never paired with B's question", () => {
    const a = user("question A");
    const b = user("question B");
    // B was asked while A ran, and B's answer landed first.
    const turns = readTurns([a, b, reply(b, "answer to B"), reply(a, "answer to A")]);
    expect(turns.map((t) => [t.text, t.answer])).toEqual([
      ["question A", "answer to A"],
      ["question B", "answer to B"],
    ]);
  });

  it("a question no answer replies to reads as interrupted, wherever it sits", () => {
    const hello = user("hello");
    const lost = user("what does it hold?");
    const last = user("and now?");
    const turns = readTurns([hello, reply(hello, "Hi."), lost, last, reply(last, "Answer.")]);
    expect(turns.map((t) => [t.text, t.state])).toEqual([
      ["hello", "done"],
      ["what does it hold?", "interrupted"],
      ["and now?", "done"],
    ]);
    expect(turns[1]).toMatchObject({ answer: "", steps: [], outcome: null, answeredAt: null });
  });

  it("a failed answer reads as failed, with its steps kept", () => {
    const q = user("what does it hold?");
    const [turn] = readTurns([q, reply(q, "", "failed")]);
    expect(turn).toMatchObject({ state: "failed", answer: "" });
    expect(turn.steps).toHaveLength(1);
  });

  it("ignores an answer that replies to nothing in the thread, and an empty thread", () => {
    const gone = user("deleted");
    expect(readTurns([reply(gone, "orphan")])).toEqual([]);
    expect(readTurns([])).toEqual([]);
  });
});

describe("historyOf", () => {
  it("is each question and the answer of every answered turn; failed and interrupted turns have no answer", () => {
    const [a, b, c] = [user("a"), user("b"), user("c")];
    const turns = readTurns([a, reply(a, "A."), b, reply(b, "", "failed"), c]);
    expect(historyOf(turns)).toEqual([
      { role: "user", text: "a" },
      { role: "assistant", text: "A." },
      { role: "user", text: "b" },
      { role: "user", text: "c" },
    ]);
  });

  it("keeps the newest MAX_HISTORY_TURNS messages and cuts long text", () => {
    const messages = Array.from({ length: MAX_HISTORY_TURNS }, (_, i) => {
      const q = user(`q${i}`);
      return [q, reply(q, `a${i}`)];
    }).flat();
    const history = historyOf(readTurns(messages));
    expect(history).toHaveLength(MAX_HISTORY_TURNS);
    expect(history.at(-1)).toEqual({ role: "assistant", text: `a${MAX_HISTORY_TURNS - 1}` });
    const long = historyOf(readTurns([user("x".repeat(MAX_CHAT_TEXT + 50))]));
    expect(long[0].text).toHaveLength(MAX_CHAT_TEXT);
  });
});

describe("retriedTurn", () => {
  it("is the newest turn when it asked this text and was failed or never answered", () => {
    const a = user("what is this?");
    expect(retriedTurn(readTurns([a]), "what is this?")?.id).toBe(a.id);
    const b = user("what is this?");
    expect(retriedTurn(readTurns([b, reply(b, "", "failed")]), "what is this?")?.id).toBe(b.id);
  });

  it("is null for a done turn, another text, an older turn or an empty thread", () => {
    const a = user("q");
    const lastOne = user("other");
    expect(retriedTurn(readTurns([a, reply(a, "Fine.")]), "q")).toBeNull();
    expect(retriedTurn(readTurns([a]), "different")).toBeNull();
    expect(retriedTurn(readTurns([a, lastOne]), "q")).toBeNull();
    expect(retriedTurn([], "q")).toBeNull();
  });
});

describe("isRetryableOutcome", () => {
  const checked = { kind: "wallet" as const, address: ADDRESS, network: "mainnet" as const, summary: "A wallet." };
  it("is an undecided answer or an offline one with no kind found", () => {
    expect(isRetryableOutcome({ result: null, agent: "answered", undecidedLine: "Couldn't check." })).toBe(true);
    expect(isRetryableOutcome({ result: null, agent: "offline", reply: "Thresh is offline." })).toBe(true);
  });
  it("is not an answer: a plain reply, or a checked address (even with the model offline)", () => {
    const plain: OnboardOutcome = { result: null, agent: "answered", reply: "Hello." };
    expect(isRetryableOutcome(plain)).toBe(false);
    expect(isRetryableOutcome({ result: checked, agent: "offline" })).toBe(false);
    expect(isRetryableOutcome(null)).toBe(false);
  });
});
