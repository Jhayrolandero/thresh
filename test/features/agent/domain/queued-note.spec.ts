import { describe, expect, it } from "vitest";

import { queueNote, settleNote, type QueuedNote } from "@/features/agent/domain/queued-note";
import type { Mention } from "@/features/agent/domain/side-chat";

const RULE: Mention = { kind: "rule", label: "no coin above 40%", token: '@rule "no coin above 40%"', ref: "r-1" };
const note = (text: string, mentions: Mention[] = []): QueuedNote => ({ text, mentions });

describe("the queued note", () => {
  it("queues the trimmed text; blank text queues nothing and keeps the waiting note", () => {
    expect(queueNote(null, "  also check the holders ")).toEqual(note("also check the holders"));
    expect(queueNote(null, "   ")).toBeNull();
    expect(queueNote(note("first"), "")).toEqual(note("first"));
  });

  it("a second note replaces the first: one at a time", () => {
    expect(queueNote(note("first"), "second")).toEqual(note("second"));
  });

  it("keeps the mentions picked in the note, and a replacing note brings its own", () => {
    expect(queueNote(null, 'is @rule "no coin above 40%" broken?', [RULE])).toEqual(note('is @rule "no coin above 40%" broken?', [RULE]));
    expect(queueNote(note("first", [RULE]), "second")).toEqual(note("second"));
  });

  it("is sent with its mentions when the running turn ends with an answer, and cleared", () => {
    expect(settleNote(note("also check the holders"), "running", "done")).toEqual({ queued: null, send: note("also check the holders") });
    expect(settleNote(note("is the rule broken?", [RULE]), "running", "done").send).toEqual(note("is the rule broken?", [RULE]));
  });

  it("is not sent while the turn runs, after a failure, or when nothing was running", () => {
    expect(settleNote(note("note"), "running", "running")).toEqual({ queued: note("note"), send: null });
    expect(settleNote(note("note"), "running", "error")).toEqual({ queued: note("note"), send: null });
    expect(settleNote(note("note"), "done", "done")).toEqual({ queued: note("note"), send: null });
    expect(settleNote(note("note"), null, "done")).toEqual({ queued: note("note"), send: null });
  });

  it("with no note waiting, nothing is sent", () => {
    expect(settleNote(null, "running", "done")).toEqual({ queued: null, send: null });
  });
});
