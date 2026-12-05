import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AskThresh, GroupAnswer } from "@/features/telegram/application/ask-thresh";
import type { RecordActivity } from "@/features/ops/application/record-activity";
import { createAnswerProgress } from "@/features/telegram/application/answer-progress";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import {
  ADMIN_CHECK_FAILED_LINE,
  ANSWER_FAILED_LINE,
  BAD_CODE_LINE,
  EMPTY_QUESTION_LINE,
  HOURLY_LINE,
  NOT_ADMIN_LINE,
  NOT_LINKED_LINE,
  NO_CODE_LINE,
  PRIVATE_CHAT_LINE,
  QUEUED_LINE,
} from "@/features/telegram/domain/copy";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";

import { ACTION_TTL_MS, PROPOSAL_FOOTER, callbackData } from "@/features/telegram/domain/pending-action";

import { ADMIN, BOT, HOOK_TIMEOUT_MS, MEMBER, T0, WALLET, fakeApi, groupMessage, mention, proposes, says, stableRuleAction, testDatabase } from "./fakes";

const CHAT = -1003141592653;

describe("the Telegram message handler (real repositories, fake Telegram and fake Thresh)", () => {
  const database = testDatabase();
  let treasuryId: string;
  let clock = T0;
  let api: ReturnType<typeof fakeApi>;
  let ask: ReturnType<typeof vi.fn<AskThresh>>;
  let record: ReturnType<typeof vi.fn<RecordActivity>>;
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
    ask = vi.fn<AskThresh>(async () => says("It holds 3 coins."));
    work = [];
    record = vi.fn<RecordActivity>(async () => undefined);
    handle = createMessageHandler({
      bot: BOT,
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      ask,
      limiter: createChatLimiter({ now: () => clock }),
      now: () => clock,
      record,
      background: (w) => work.push(w),
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  describe("linking", () => {
    it("/link with a valid code links the group and says so", async () => {
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));

      expect((await database.telegram.listByChat(CHAT))[0]).toMatchObject({ treasuryId, chatTitle: "Studio team" });
      expect(api.sent).toEqual([
        {
          chatId: CHAT,
          replyToMessageId: 42,
          text: "Linked to Studio treasury. I'll post payments out, big price moves and broken rules here. Mention me to ask anything. I can't move money.",
        },
      ]);
    });

    it("notes the link in the activity log: the wallet that asked for the code on the web, the Telegram user who sent it, the treasury", async () => {
      const WALLET_OF_ASKER = "H4kPmaya111111111111111111111111111111v9Xe";
      await database.telegram.issueCode({ treasuryId, code: "WLT2-1111", expiresAt: new Date(clock + 10 * 60_000), issuedByWallet: WALLET_OF_ASKER });
      await handle(groupMessage({ text: "/link WLT2-1111" }));
      expect(record).toHaveBeenCalledTimes(1);
      expect(record).toHaveBeenCalledWith({ action: "telegram_link", wallet: WALLET_OF_ASKER, telegramUserId: ADMIN.id, treasury: { id: treasuryId } });
    });

    it("a code made by a script has no wallet to name, and a code that fails is not logged", async () => {
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: "telegram_link", wallet: null }));
      record.mockClear();
      await handle(groupMessage({ text: "/link ZZZZ-0000" }));
      await handle(groupMessage({ text: "/link" }));
      expect(record).not.toHaveBeenCalled();
    });

    it("still links and answers when the activity log fails", async () => {
      record.mockRejectedValue(new Error("db down"));
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      expect(api.sent[0].text).toMatch(/^Linked to Studio treasury\./);
    });

    it("/start <code> (what Add to a Telegram group sends) links too, with or without @bot", async () => {
      await newCode();
      await handle(groupMessage({ text: "/start@thresh_treasury_bot 7GK2-4821", chatKind: "group" }));
      expect(await database.telegram.listByChat(CHAT)).toHaveLength(1);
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
      expect(await database.telegram.listByChat(-200)).toEqual([]);
    });

    it("an expired code and an unknown code get the same friendly line", async () => {
      await newCode("7GK2-4821", 10 * 60_000);
      clock += 10 * 60_000 + 1;
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      await handle(groupMessage({ text: "/link ZZZZ-0000" }));
      await handle(groupMessage({ text: "/link not-a-code" }));
      expect(api.sent.map((s) => s.text)).toEqual([BAD_CODE_LINE, BAD_CODE_LINE, BAD_CODE_LINE]);
      expect(await database.telegram.listByChat(CHAT)).toEqual([]);
    });

    it("a used code in the group it already linked says so, not that it didn't work", async () => {
      await newCode();
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      await handle(groupMessage({ text: "/link 7GK2-4821" }));
      expect(api.sent[1].text).toBe("This group is already linked to Studio treasury. Mention me to ask anything.");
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
      expect(await database.telegram.listByChat(CHAT)).toEqual([]);
    });

    it("in a private chat it explains how to add the bot to a group, and spends no code", async () => {
      await newCode();
      await handle(groupMessage({ chatKind: "private", chatId: 5, text: "/start 7GK2-4821" }));
      await handle(groupMessage({ chatKind: "private", chatId: 5, text: "hi" }));
      expect(api.sent.map((s) => s.text)).toEqual([PRIVATE_CHAT_LINE, PRIVATE_CHAT_LINE]);
      expect(await database.telegram.redeemCode("7GK2-4821", new Date(clock))).toMatchObject({ treasuryId });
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
      expect(ask).toHaveBeenCalledWith({
        text: "what do we hold?",
        treasuries: [{ id: treasuryId, label: "Studio treasury", address: WALLET, network: "mainnet" }],
        repliedTo: undefined,
        repliedToTreasuryId: undefined,
      });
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
      let finish: (answer: GroupAnswer) => void = () => {};
      ask.mockReturnValueOnce(new Promise<GroupAnswer>((resolve) => (finish = resolve)));
      await handle(mention("slow one"));
      expect(api.sent).toEqual([]); // still thinking, and handle() already resolved
      finish(says("done"));
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual(["done"]);
    });

    it("one question at a time per chat: later mentions wait their turn and are answered in arrival order", async () => {
      let finish: (answer: GroupAnswer) => void = () => {};
      ask.mockReturnValueOnce(new Promise<GroupAnswer>((resolve) => (finish = resolve)));
      ask.mockResolvedValueOnce(says("second answer"));
      ask.mockResolvedValueOnce(says("third answer"));
      await handle(mention("first"));
      await handle(mention("second", { messageId: 43 }));
      await handle(mention("third", { messageId: 44 }));
      expect(api.sent).toEqual([
        { chatId: CHAT, text: QUEUED_LINE, replyToMessageId: 43 },
        { chatId: CHAT, text: QUEUED_LINE, replyToMessageId: 44 },
      ]);
      expect(ask).toHaveBeenCalledTimes(1);
      finish(says("first answer"));
      await settle();
      await vi.waitFor(() => expect(api.sent).toHaveLength(5));
      expect(api.sent.slice(2)).toEqual([
        { chatId: CHAT, text: "first answer", replyToMessageId: 42 },
        { chatId: CHAT, text: "second answer", replyToMessageId: 43 },
        { chatId: CHAT, text: "third answer", replyToMessageId: 44 },
      ]);
      expect(ask.mock.calls.map((c) => c[0].text)).toEqual(["first", "second", "third"]);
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

  describe("progress while a question is answered", () => {
    let withProgress: ReturnType<typeof createMessageHandler>;
    beforeEach(async () => {
      await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
      withProgress = createMessageHandler({
        bot: BOT,
        api,
        telegram: database.telegram,
        treasuries: database.treasuries,
        ask,
        limiter: createChatLimiter({ now: () => clock }),
        now: () => clock,
        background: (w) => work.push(w),
        progress: createAnswerProgress({ api, now: () => clock, every: () => () => {} }),
      });
    });

    it("replies with a placeholder, deletes it, then sends the answer as a new reply", async () => {
      await withProgress(mention("what do we hold?"));
      await settle();
      expect(api.placeholders).toEqual([{ chatId: CHAT, messageId: 900, text: "Thresh is on it…", replyToMessageId: 42 }]);
      expect(api.deleted).toEqual([{ chatId: CHAT, messageId: 900 }]);
      expect(api.sent).toEqual([{ chatId: CHAT, text: "It holds 3 coins.", replyToMessageId: 42 }]);
      expect(api.typing).toEqual([CHAT]);
    });

    it("shows the agent's current step on the placeholder", async () => {
      ask.mockImplementation(async (question) => {
        clock += 2_000;
        question.onStep?.({ id: "s1", tool: "coin_market", label: "Reading coin prices", status: "running", by: "agent" });
        return says("BTC is up.");
      });
      await withProgress(mention("price of btc?"));
      await settle();
      expect(api.edits).toEqual([{ chatId: CHAT, messageId: 900, text: "Reading coin prices…" }]);
    });

    it("edits the placeholder into the answer when it cannot be deleted", async () => {
      api.state.deleteFails = true;
      await withProgress(mention("what do we hold?"));
      await settle();
      expect(api.edits).toEqual([{ chatId: CHAT, messageId: 900, text: "It holds 3 coins." }]);
      expect(api.sent).toEqual([]);
    });

    it("deletes the placeholder and sends the offline line when the agent fails", async () => {
      ask.mockRejectedValue(new Error("model down"));
      await withProgress(mention("what do we hold?"));
      await settle();
      expect(api.deleted).toEqual([{ chatId: CHAT, messageId: 900 }]);
      expect(api.sent).toEqual([{ chatId: CHAT, text: ANSWER_FAILED_LINE, replyToMessageId: 42 }]);
    });

    it("posts no placeholder for instant replies or messages it ignores", async () => {
      await withProgress(mention("   "));
      await withProgress(groupMessage({ text: "lunch at 1?" }));
      await settle();
      expect(api.placeholders).toEqual([]);
      expect(ask).not.toHaveBeenCalled();
    });
  });

  describe("changes Thresh proposes", () => {
    const rule = stableRuleAction();
    const rename = { kind: "rename" as const, label: "Ops Squad" };

    beforeEach(async () => {
      await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    });

    it("an admin's request is stored as a pending action and shown with Save and Cancel, nothing changed yet", async () => {
      ask.mockResolvedValueOnce(proposes(rule));
      await handle(mention("keep at least 30% in stablecoins"));
      await settle();

      expect(api.sent).toEqual([]);
      expect(api.buttons).toHaveLength(1);
      const [shown] = api.buttons;
      expect(shown.text).toBe(`Add this rule?\n"${rule.text}"\n${rule.preview}\n\n${PROPOSAL_FOOTER}`);
      expect(shown.replyToMessageId).toBe(42);
      const stored = await database.telegram.getAction(shown.save.split(":")[1]);
      expect(stored).toMatchObject({ treasuryId, chatId: CHAT, requestedBy: ADMIN.id, status: "pending", messageId: shown.messageId, action: rule });
      expect(stored?.expiresAt.getTime()).toBe(T0 + ACTION_TTL_MS);
      expect(shown.save).toBe(callbackData(stored?.id ?? "", "save"));
      expect(await database.rules.listByTreasury(treasuryId)).toEqual([]);
    });

    it("a member who is not an admin gets the fixed line and nothing is stored", async () => {
      ask.mockResolvedValueOnce(proposes(rule));
      await handle(mention("keep at least 30% in stablecoins", { from: MEMBER }));
      await settle();
      expect(api.sent).toEqual([{ chatId: CHAT, text: NOT_ADMIN_LINE, replyToMessageId: 42 }]);
      expect(api.buttons).toEqual([]);
    });

    it("a non-admin who asks for a change always gets the admin line, even when every proposal was dropped", async () => {
      // e.g. a rule naming a coin the treasury doesn't hold: no buttons, only the checker's reason.
      ask.mockResolvedValue({ text: 'Not added: "keep BONK under 10%". This treasury doesn\'t hold BONK, so there is nothing to check.', actions: [], notes: [], changeRequested: true });
      await handle(mention("keep BONK under 10%", { from: MEMBER }));
      await settle();
      expect(api.sent).toEqual([{ chatId: CHAT, text: NOT_ADMIN_LINE, replyToMessageId: 42 }]);
      expect(api.buttons).toEqual([]);

      // An admin asking the same thing is told why nothing was proposed.
      api.sent.length = 0;
      await handle(mention("keep BONK under 10%"));
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual(['Not added: "keep BONK under 10%". This treasury doesn\'t hold BONK, so there is nothing to check.']);
      expect(api.buttons).toEqual([]);
    });

    it("a change request that Telegram can't verify is not answered either", async () => {
      api.state.adminCheckFails = true;
      ask.mockResolvedValueOnce({ text: "I can't do that kind of rule.", actions: [], notes: [], changeRequested: true });
      await handle(mention("tell us when whales sell"));
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual([ADMIN_CHECK_FAILED_LINE]);
    });

    it("a message with no sender (sent as the group itself) is refused the same way", async () => {
      ask.mockResolvedValueOnce(proposes(rename));
      await handle(mention("call this treasury Ops Squad", { from: undefined }));
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual([NOT_ADMIN_LINE]);
      expect(api.buttons).toEqual([]);
    });

    it("questions stay open to every member, and ask nothing of Telegram about admins", async () => {
      const isAdmin = vi.spyOn(api, "isAdmin");
      await handle(mention("what do we hold?", { from: MEMBER }));
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual(["It holds 3 coins."]);
      expect(isAdmin).not.toHaveBeenCalled();
    });

    it("fails closed when Telegram can't say who is an admin", async () => {
      api.state.adminCheckFails = true;
      ask.mockResolvedValueOnce(proposes(rename));
      await handle(mention("call this treasury Ops Squad"));
      await settle();
      expect(api.sent.map((s) => s.text)).toEqual([ADMIN_CHECK_FAILED_LINE]);
      expect(api.buttons).toEqual([]);
    });

    it("each proposal gets its own message, then the notes about what was not used", async () => {
      ask.mockResolvedValueOnce({ text: "ignored", actions: [rule, rename], notes: ['Not added: "tell me about whales". It needs data Thresh does not have.'], changeRequested: true });
      await handle(mention("do both"));
      await settle();
      expect(api.buttons.map((b) => b.text.split("\n")[0])).toEqual(["Add this rule?", 'Rename the treasury to "Ops Squad"?']);
      expect(new Set(api.buttons.map((b) => b.save)).size).toBe(2);
      expect(api.sent.map((s) => s.text)).toEqual(['Not added: "tell me about whales". It needs data Thresh does not have.']);
    });

    it("the model's own words are not sent next to a proposal (it could claim it was saved)", async () => {
      ask.mockResolvedValueOnce({ text: "Saved! Done.", actions: [rename], notes: [], changeRequested: true });
      await handle(mention("call this treasury Ops Squad"));
      await settle();
      expect([...api.sent, ...api.buttons].some((m) => m.text.includes("Saved! Done."))).toBe(false);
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
