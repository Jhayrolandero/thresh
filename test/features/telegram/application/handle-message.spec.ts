import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AskThresh } from "@/features/telegram/application/ask-thresh";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import {
  ANSWER_FAILED_LINE,
  BAD_CODE_LINE,
  BUSY_LINE,
  EMPTY_QUESTION_LINE,
  HOURLY_LINE,
  NOT_LINKED_LINE,
  NO_CODE_LINE,
  PRIVATE_CHAT_LINE,
} from "@/features/telegram/domain/copy";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";

import { BOT, HOOK_TIMEOUT_MS, T0, WALLET, fakeApi, groupMessage, mention, testDatabase } from "./fakes";

const CHAT = -1003141592653;

describe("the Telegram message handler (real repositories, fake Telegram and fake Thresh)", () => {
  const database = testDatabase();
  let treasuryId: string;
  let clock = T0;
  let api: ReturnType<typeof fakeApi>;
  let ask: ReturnType<typeof vi.fn<AskThresh>>;
  let work: Promise<void>[];
  let handle: ReturnType<typeof createMessageHandler>;

  const newCode = async (code = "7GK2-4821", expiresInMs = 10 * 60_000) =>
    database.telegram.issueCode({ treasuryId, code, expiresAt: new Date(clock + expiresInMs) });
  const settle = () => Promise.all(work);

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    treasuryId = (await database.treasuries.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Studio treasury" })).id;
    clock = T0;
    api = fakeApi();
    ask = vi.fn<AskThresh>(async () => "It holds 3 coins.");
    work = [];
    handle = createMessageHandler({
      bot: BOT,
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      ask,
      limiter: createChatLimiter({ now: () => clock }),
      now: () => clock,
      background: (w) => work.push(w),
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  describe("linking", () => {
    it("/link with a valid code links the group and says so", async () => {
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));

      expect(await database.telegram.findByChat(CHAT)).toMatchObject({ treasuryId, chatTitle: "Studio team" });
      expect(api.sent).toEqual([
        {
          chatId: CHAT,
          replyToMessageId: 42,
          text: "Linked to Studio treasury. I'll post payments out, big price moves and broken rules here. Mention me to ask anything. I can't move money.",
        },
      ]);
    });

    it("/start <code> (what Add to a Telegram group sends) links too, with or without @bot", async () => {
      await newCode();
      await handle(groupMessage({ text: "/start@thresh_treasury_bot 7GK2-4821", chatKind: "group" }));
      expect(await database.telegram.findByChat(CHAT)).not.toBeNull();
      expect(api.sent[0].text).toMatch(/^Linked to Studio treasury\./);
    });

    it("an unnamed treasury is called by its short address", async () => {
      await database.treasuries.remove(WALLET, "mainnet");
      treasuryId = (await database.treasuries.watch({ address: WALLET, network: "mainnet", kind: "wallet" })).id;
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      expect(api.sent[0].text).toMatch(/^Linked to GAdn…bJA2\./);
    });

    it("a code works once: the second group is told it didn't work and is not linked", async () => {
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      await handle(groupMessage({ chatId: -200, text: "/link 7GK2-4821" }));
      expect(api.sent[1].text).toBe(BAD_CODE_LINE);
      expect(await database.telegram.findByChat(-200)).toBeNull();
    });

    it("an expired code and an unknown code get the same friendly line", async () => {
      await newCode("7GK2-4821", 10 * 60_000);
      clock += 10 * 60_000 + 1;
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      await handle(groupMessage({ text: "/link ZZZZ-0000" }));
      await handle(groupMessage({ text: "/link not-a-code" }));
      expect(api.sent.map((s) => s.text)).toEqual([BAD_CODE_LINE, BAD_CODE_LINE, BAD_CODE_LINE]);
      expect(await database.telegram.findByChat(CHAT)).toBeNull();
    });

    it("/link with no code says how to use it", async () => {
      await handle(groupMessage({ text: "/link" }));
      expect(api.sent[0].text).toBe(NO_CODE_LINE);
    });

    it("a code for a treasury that was deleted since is just a bad code", async () => {
      await newCode();
      await database.treasuries.remove(WALLET, "mainnet");
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      expect(api.sent[0].text).toBe(BAD_CODE_LINE);
    });

    it("linking again moves the treasury to the new group", async () => {
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      await newCode("8HM3-5932");
      await handle(groupMessage({ chatId: -300, chatTitle: "New group", text: "/link 8HM3-5932" }));
      expect(await database.telegram.findByTreasury(treasuryId)).toMatchObject({ chatId: -300, chatTitle: "New group" });
      expect(await database.telegram.findByChat(CHAT)).toBeNull();
    });

    it("in a private chat it explains how to add the bot to a group, and spends no code", async () => {
      await newCode();
      await handle(groupMessage({ chatKind: "private", chatId: 5, text: "/start 7GK2-4821" }));
      await handle(groupMessage({ chatKind: "private", chatId: 5, text: "hi" }));
      expect(api.sent.map((s) => s.text)).toEqual([PRIVATE_CHAT_LINE, PRIVATE_CHAT_LINE]);
      expect(await database.telegram.redeemCode("7GK2-4821", new Date(clock))).toBe(treasuryId);
    });

    it("a channel is ignored", async () => {
      await newCode();
      await handle(groupMessage({ chatKind: "channel", text: "/link 7GK2-4821" }));
      expect(api.sent).toEqual([]);
    });

    it("a command for another bot is ignored", async () => {
      await newCode();
      await handle(groupMessage({ text: "/link@other_bot 7GK2-4821" }));
      expect(api.sent).toEqual([]);
    });
  });

  describe("questions", () => {
    beforeEach(async () => {
      await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    });

    it("answers a mention for the linked treasury, as a reply, with the mention stripped", async () => {
      await handle(mention("what do we hold?"));
      await settle();
      expect(ask).toHaveBeenCalledWith({ text: "what do we hold?", treasury: { address: WALLET, network: "mainnet" }, repliedTo: undefined });
      expect(api.typing).toEqual([CHAT]);
      expect(api.sent).toEqual([{ chatId: CHAT, text: "It holds 3 coins.", replyToMessageId: 42 }]);
    });

    it("answers a reply to the bot, and hands over what the bot said", async () => {
      await handle(groupMessage({ text: "and in dollars?", replyTo: { fromUserId: BOT.id, text: "It holds 3 coins." } }));
      await settle();
      expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "and in dollars?", repliedTo: "It holds 3 coins." }));
    });

    it("a reply to a person is not for the bot, and neither is plain chatter", async () => {
      await handle(groupMessage({ text: "and in dollars?", replyTo: { fromUserId: 12, text: "hi" } }));
      await handle(groupMessage({ text: "lunch at 1?" }));
      await settle();
      expect(ask).not.toHaveBeenCalled();
      expect(api.sent).toEqual([]);
    });

    it("the handler returns before the answer is done: another group can link meanwhile", async () => {
      let finish: (text: string) => void = () => {};
      ask.mockReturnValueOnce(new Promise<string>((resolve) => (finish = resolve)));
      await handle(mention("slow one"));
      expect(api.sent).toEqual([]); // still thinking, and handle() already resolved
      finish("done");
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual(["done"]);
    });

    it("one question at a time per chat: a second mention gets the busy line, then the first still answers", async () => {
      let finish: (text: string) => void = () => {};
      ask.mockReturnValueOnce(new Promise<string>((resolve) => (finish = resolve)));
      await handle(mention("first"));
      await handle(mention("second", { messageId: 43 }));
      expect(api.sent).toEqual([{ chatId: CHAT, text: BUSY_LINE, replyToMessageId: 43 }]);
      finish("first answer");
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual([BUSY_LINE, "first answer"]);
      await handle(mention("third"));
      await settle();
      expect(ask).toHaveBeenCalledTimes(2);
    });

    it("20 an hour per chat, then the hourly line", async () => {
      for (let i = 0; i < 20; i += 1) {
        await handle(mention(`q${i}`));
        await settle();
      }
      await handle(mention("one too many"));
      await settle();
      expect(ask).toHaveBeenCalledTimes(20);
      expect(api.sent.at(-1)?.text).toBe(HOURLY_LINE);
    });

    it("a failing agent gets an error line and frees the chat", async () => {
      ask.mockRejectedValueOnce(new Error("connect ECONNREFUSED http://secret-proxy.test"));
      await handle(mention("what do we hold?"));
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual([ANSWER_FAILED_LINE]);
      await handle(mention("again"));
      await settle();
      expect(api.sent.at(-1)?.text).toBe("It holds 3 coins.");
    });

    it("a bare mention asks what they want", async () => {
      await handle(mention(""));
      expect(api.sent[0].text).toBe(EMPTY_QUESTION_LINE);
      expect(ask).not.toHaveBeenCalled();
    });

    it("a very long message is cut before it reaches the agent", async () => {
      await handle(mention("x".repeat(5000)));
      await settle();
      expect(ask.mock.calls[0][0].text).toHaveLength(2000);
    });
  });

  it("an unlinked group is told so, and the agent is not called", async () => {
    await handle(mention("what do we hold?"));
    expect(api.sent).toEqual([{ chatId: CHAT, text: NOT_LINKED_LINE, replyToMessageId: 42 }]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("after the treasury is unlinked the group is unlinked again", async () => {
    await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    await database.telegram.unlink(treasuryId);
    await handle(mention("what do we hold?"));
    expect(api.sent[0].text).toBe(NOT_LINKED_LINE);
  });
});
