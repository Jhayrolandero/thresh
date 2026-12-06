import { describe } from "vitest";

import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";

import { chatLimiterContract } from "./chat-limiter-contract";

describe("createChatLimiter (in memory)", () => {
  chatLimiterContract((now, perHour) => createChatLimiter({ now, perHour }));
});
