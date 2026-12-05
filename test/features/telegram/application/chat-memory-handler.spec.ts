import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AskThresh } from "@/features/telegram/application/ask-thresh";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import { createChatMemory, MEMORY_TTL_MS } from "@/features/telegram/domain/chat-memory";
import { NOT_ADMIN_LINE } from "@/features/telegram/domain/copy";
import { PROPOSAL_FOOTER } from "@/features/telegram/domain/pending-action";

import { ADMIN, BOT, HOOK_TIMEOUT_MS, MEMBER, T0, WALLET, fakeApi, groupMessage, mention, proposes, says, stableRuleAction, testDatabase } from "./fakes";

const CHAT = -1003141592653;

describe("the group chat remembers its own conversation with Thresh (user, 2026-12-05)", () => {
  const database = testDatabase();
  let clock = T0;
  let api: ReturnType<typeof fakeApi>;
  let ask: ReturnType<typeof vi.fn<AskThresh>>;
  let work: Promise<void>[];
  let handle: ReturnType<typeof createMessageHandler>;
  const settle = () => Promise.all(work);
  const historyOf = (call: number) => ask.mock.calls[call][0].history;

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    const treasuryId = (await database.treasuries.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Studio treasury" })).id;
    await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    clock = T0;
    api = fakeApi();
    ask = vi.fn<AskThresh>(async () => says("Here is a rule idea."));
    work = [];
    handle = createMessageHandler({
      bot: BOT,
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      ask,
      limiter: createChatLimiter({ now: () => clock }),
      memory: createChatMemory({ now: () => clock }),
      now: () => clock,
      background: (w) => work.push(w),
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  const askAndSettle = async (text: string, over = {}) => {
    await handle(mention(text, over));
    await settle();
    clock += 60_000;
  };

  it("passes the earlier question and answer as history, so a terse follow-up ('anything') has something to follow", async () => {
    await askAndSettle("suggest a rule for my squad");
    await askAndSettle("anything", { from: MEMBER, messageId: 43 });

    expect(historyOf(0)).toEqual([]);
    expect(historyOf(1)).toEqual([
      { role: "user", text: "suggest a rule for my squad" },
      { role: "assistant", text: "Here is a rule idea." },
    ]);
  });

  it("is per chat: another group's questions are never shown to this one", async () => {
    await askAndSettle("suggest a rule for my squad");
    const other = await database.treasuries.watch({ address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", network: "mainnet", kind: "wallet" });
    await database.telegram.link({ treasuryId: other.id, chatId: -500, chatTitle: "Other", now: new Date(T0) });
    await askAndSettle("hello", { chatId: -500 });
    expect(historyOf(1)).toEqual([]);
  });

  it("forgets after 24 hours", async () => {
    await askAndSettle("first question");
    clock += MEMORY_TTL_MS;
    await askAndSettle("a day later");
    expect(historyOf(1)).toEqual([]);
  });

  it("remembers what the group was shown: a proposal's own text, not the model's unsent words", async () => {
    ask.mockResolvedValueOnce(proposes(stableRuleAction()));
    await askAndSettle("suggest a rule");
    await askAndSettle("and another?", { messageId: 44 });
    const assistant = historyOf(1)?.find((turn) => turn.role === "assistant");
    expect(assistant?.text).toContain("Add this rule?");
    expect(assistant?.text).toContain(PROPOSAL_FOOTER);
    expect(assistant?.text).not.toContain("Here you go.");
  });

  it("does not remember a refusal (a non-admin's change request) or a failed answer", async () => {
    ask.mockResolvedValueOnce({ ...proposes(stableRuleAction()) });
    await askAndSettle("add a rule", { from: MEMBER });
    expect(api.sent.at(-1)?.text).toBe(NOT_ADMIN_LINE);
    ask.mockRejectedValueOnce(new Error("model down"));
    await askAndSettle("what do we hold?", { messageId: 45 });
    await askAndSettle("hello", { messageId: 46 });
    expect(historyOf(2)).toEqual([]);
  });

  it("a reply to a remembered bot message is handed over as repliedTo without doubling it in the history", async () => {
    await askAndSettle("what do we hold?", { from: ADMIN });
    await handle(groupMessage({ text: "and in dollars?", replyTo: { fromUserId: BOT.id, text: "Here is a rule idea." } }));
    await settle();
    expect(ask.mock.calls[1][0].repliedTo).toBe("Here is a rule idea.");
    expect(historyOf(1)).toHaveLength(2);
  });
});
