import { describe, expect, it, vi } from "vitest";

import { announceSessionChange, sessionVersion, subscribeSession } from "@/features/auth/presentation/session-signal";

describe("session signal", () => {
  it("counts each login or logout and tells the subscribed panels", () => {
    const listener = vi.fn();
    const off = subscribeSession(listener);
    const before = sessionVersion();
    announceSessionChange();
    announceSessionChange();
    expect(sessionVersion()).toBe(before + 2);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    announceSessionChange();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
