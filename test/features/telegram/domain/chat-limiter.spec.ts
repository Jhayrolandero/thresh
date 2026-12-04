import { describe, expect, it } from "vitest";

import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";

const HOUR = 60 * 60 * 1000;

describe("createChatLimiter", () => {
  it("lets one question run at a time per chat, and other chats run alongside", () => {
    const limiter = createChatLimiter({ now: () => 0 });
    expect(limiter.admit(1)).toBe("ok");
    expect(limiter.admit(1)).toBe("busy");
    expect(limiter.admit(2)).toBe("ok");
    limiter.finish(1);
    expect(limiter.admit(1)).toBe("ok");
  });

  it("allows 20 an hour, then refuses until the oldest ages out", () => {
    let time = 0;
    const limiter = createChatLimiter({ now: () => time });
    for (let i = 0; i < 20; i += 1) {
      time = i * 1000;
      expect(limiter.admit(1)).toBe("ok");
      limiter.finish(1);
    }
    time = 30_000;
    expect(limiter.admit(1)).toBe("hourly");
    time = HOUR + 1;
    expect(limiter.admit(1)).toBe("ok");
  });

  it("a refused question does not count, and busy beats the hourly count", () => {
    const limiter = createChatLimiter({ now: () => 0, perHour: 1 });
    expect(limiter.admit(1)).toBe("ok");
    expect(limiter.admit(1)).toBe("busy");
    limiter.finish(1);
    expect(limiter.admit(1)).toBe("hourly");
  });
});
