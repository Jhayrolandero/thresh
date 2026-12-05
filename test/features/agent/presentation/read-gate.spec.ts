import { describe, expect, it } from "vitest";

import { createReadGate } from "@/features/agent/presentation/read-gate";

describe("the read gate", () => {
  it("a read stays current until something replaces or cancels it", () => {
    const gate = createReadGate();
    const read = gate.begin();
    expect(read.signal.aborted).toBe(false);
  });

  it("starting a read aborts the one before: only the newest may apply its result", () => {
    const gate = createReadGate();
    const first = gate.begin();
    const second = gate.begin();
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
  });

  it("cancel aborts the current read (a new chat, a sent message, a changed treasury, network or wallet)", () => {
    const gate = createReadGate();
    const read = gate.begin();
    gate.cancel();
    expect(read.signal.aborted).toBe(true);
    // Nothing to cancel is fine, and a read after a cancel is current again.
    gate.cancel();
    expect(gate.begin().signal.aborted).toBe(false);
  });
});
