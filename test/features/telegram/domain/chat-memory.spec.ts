import { describe, expect, it } from "vitest";

import { MAX_CHAT_TEXT } from "@/features/agent/domain/chat-history";
import { MEMORY_MAX_CHATS, MEMORY_TTL_MS, MEMORY_TURNS, createChatMemory } from "@/features/telegram/domain/chat-memory";

describe("createChatMemory", () => {
  it("remembers each answered question as a user turn and an assistant turn, oldest first, per chat", async () => {
    let now = 1_000;
    const memory = createChatMemory({ now: () => now });
    await memory.remember(1, { question: "suggest a rule", answer: "Here is one: keep SOL under 50%." });
    now += 5_000;
    await memory.remember(1, { question: "anything", answer: "Done." });
    await memory.remember(2, { question: "other chat", answer: "ok" });

    expect((await memory.recall(1))).toEqual([
      { role: "user", text: "suggest a rule" },
      { role: "assistant", text: "Here is one: keep SOL under 50%." },
      { role: "user", text: "anything" },
      { role: "assistant", text: "Done." },
    ]);
    expect((await memory.recall(2))).toEqual([
      { role: "user", text: "other chat" },
      { role: "assistant", text: "ok" },
    ]);
    expect((await memory.recall(3))).toEqual([]);
  });

  it("keeps only the last ten turns", async () => {
    const memory = createChatMemory({ now: () => 1 });
    for (let i = 1; i <= 8; i++) await memory.remember(1, { question: `q${i}`, answer: `a${i}` });
    const turns = (await memory.recall(1));
    expect(turns).toHaveLength(MEMORY_TURNS);
    expect(turns[0]).toEqual({ role: "user", text: "q4" });
    expect(turns.at(-1)).toEqual({ role: "assistant", text: "a8" });
  });

  it("forgets turns older than 24 hours, keeping the newer ones", async () => {
    let now = 0;
    const memory = createChatMemory({ now: () => now });
    await memory.remember(1, { question: "old", answer: "old answer" });
    now = MEMORY_TTL_MS - 1;
    await memory.remember(1, { question: "newer", answer: "newer answer" });
    expect((await memory.recall(1))).toHaveLength(4);
    now = MEMORY_TTL_MS + 10;
    expect((await memory.recall(1))).toEqual([
      { role: "user", text: "newer" },
      { role: "assistant", text: "newer answer" },
    ]);
    now = 2 * MEMORY_TTL_MS + 100;
    expect((await memory.recall(1))).toEqual([]);
  });

  it("cuts a long message and drops the least recently used chat past the limit", async () => {
    const memory = createChatMemory({ now: () => 1, maxChats: 2 });
    await memory.remember(1, { question: "x".repeat(MAX_CHAT_TEXT + 50), answer: "ok" });
    expect((await memory.recall(1))[0].text).toHaveLength(MAX_CHAT_TEXT);
    await memory.remember(2, { question: "b", answer: "b" });
    await memory.remember(1, { question: "again", answer: "again" });
    await memory.remember(3, { question: "c", answer: "c" });
    expect((await memory.recall(2))).toEqual([]);
    expect((await memory.recall(1)).length).toBeGreaterThan(0);
    expect((await memory.recall(3)).length).toBeGreaterThan(0);
    expect(MEMORY_MAX_CHATS).toBeGreaterThan(2);
  });
});
