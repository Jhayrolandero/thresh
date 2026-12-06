import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { executeAction } from "@/features/telegram/application/execute-action";
import { createCallbackHandler } from "@/features/telegram/application/handle-callback";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import { createBot } from "@/features/telegram/presentation/create-bot";
import type { DraftOutcome } from "@/features/vote-drafts/domain/vote-draft";

import { HOOK_TIMEOUT_MS, T0, WALLET, says, testDatabase } from "../application/fakes";

const BOT_INFO = {
  id: 777,
  is_bot: true,
  first_name: "Thresh",
  username: "thresh_treasury_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
} as const;

type ApiCall = { method: string; payload: Record<string, unknown> };

/** The bot through grammY's own pipeline, with a transformer standing in for api.telegram.org: nothing leaves the process. */
describe("createBot (grammY with a fake Telegram API)", () => {
  const database = testDatabase();
  let calls: ApiCall[];
  let work: Promise<void>[];
  let bot: ReturnType<typeof createBot>;
  let answers: string[];
  let proposal: ProposedAction | null;
  /** When set, the next question is "ambiguous": Thresh offers these treasuries (the question's own list) as buttons. */
  let ambiguous = false;
  /** What drafting a vote returns in this test. */
  let draftOutcome: DraftOutcome = { status: "refused", reason: "not in this test" };

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    await database.treasuries.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Studio treasury" });
    calls = [];
    work = [];
    answers = [];
    proposal = null;
    ambiguous = false;
    bot = createBot("123:TEST-TOKEN", {
      botInfo: BOT_INFO as never,
      build: (api, identity) => {
        const message = createMessageHandler({
          bot: identity,
          api,
          telegram: database.telegram,
          treasuries: database.treasuries,
          ask: async ({ text, treasuries }) => {
            answers.push(`${treasuries.map((t) => t.address).join(",")}|${text}`);
            if (ambiguous && treasuries.length > 1) return { choose: treasuries.map((t) => t.id) };
            return proposal ? { text: "ignored", actions: [proposal], notes: [], changeRequested: true } : says("It holds 3 coins.");
          },
          limiter: createChatLimiter({ now: () => T0 }),
          now: () => T0,
          background: (w) => work.push(w),
        });
        return { message, callback: createCallbackHandler({
          api,
          telegram: database.telegram,
          treasuries: database.treasuries,
          execute: (target, action) =>
            executeAction(
              {
                manage: { treasuries: database.treasuries, rules: database.rules, snapshot: async () => Promise.reject(new Error("no snapshot")) },
                treasuries: database.treasuries,
                draftVote: async () => draftOutcome,
                voteLinks: { appBaseUrl: "https://thresh.example", miniAppUrl: null },
              },
              target,
              action,
            ),
          resume: message.resume,
          now: () => T0,
          background: (w) => work.push(w),
        }) };
      },
    });
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      return { ok: true, result: true } as never;
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  const update = (message: Record<string, unknown>, id = 1) => ({
    update_id: id,
    message: { message_id: 10, date: 0, from: { id: 5, is_bot: false, first_name: "Maya" }, ...message },
  });
  const supergroup = { id: -1003141592653, type: "supergroup", title: "Studio team" };

  it("links a group from /start@bot <code> and replies in the thread, as plain text", async () => {
    const treasury = await database.treasuries.get(WALLET, "mainnet");
    await database.telegram.issueCode({ treasuryId: treasury?.id ?? "", code: "7GK2-4821", expiresAt: new Date(T0 + 600_000) });
    await bot.handleUpdate(update({ chat: supergroup, text: "/start@thresh_treasury_bot 7GK2-4821", entities: [{ type: "bot_command", offset: 0, length: 26 }] }) as never);

    expect((await database.telegram.listByChat(supergroup.id))[0]).toMatchObject({ chatTitle: "Studio team" });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("sendMessage");
    expect(calls[0].payload).toMatchObject({
      chat_id: supergroup.id,
      text: expect.stringMatching(/^Linked to Studio treasury\./),
      reply_parameters: { message_id: 10, allow_sending_without_reply: true },
    });
    expect(calls[0].payload.parse_mode).toBeUndefined();
  });

  it("answers an @mention for the linked treasury: typing, then the answer", async () => {
    const treasury = await database.treasuries.get(WALLET, "mainnet");
    await database.telegram.link({ treasuryId: treasury?.id ?? "", chatId: supergroup.id, chatTitle: "Studio team", now: new Date(T0) });
    await bot.handleUpdate(
      update({ chat: supergroup, text: "@thresh_treasury_bot what do we hold?", entities: [{ type: "mention", offset: 0, length: 20 }] }) as never,
    );
    await Promise.all(work);

    expect(answers).toEqual([`${WALLET}|what do we hold?`]);
    expect(calls.map((c) => c.method)).toEqual(["sendChatAction", "sendMessage"]);
    expect(calls[0].payload).toMatchObject({ chat_id: supergroup.id, action: "typing" });
    expect(calls[1].payload).toMatchObject({ text: "It holds 3 coins." });
  });

  it("answers a reply to one of the bot's own messages, even with no @mention", async () => {
    const treasury = await database.treasuries.get(WALLET, "mainnet");
    await database.telegram.link({ treasuryId: treasury?.id ?? "", chatId: supergroup.id, chatTitle: "Studio team", now: new Date(T0) });
    await bot.handleUpdate(
      update({
        chat: supergroup,
        text: "and in dollars?",
        reply_to_message: { message_id: 9, date: 0, chat: supergroup, from: { id: 777, is_bot: true, first_name: "Thresh" }, text: "It holds 3 coins." },
      }) as never,
    );
    await Promise.all(work);
    expect(answers).toEqual([`${WALLET}|and in dollars?`]);
  });

  it("stays quiet on chatter, and tells a private chat how to add it to a group", async () => {
    await bot.handleUpdate(update({ chat: supergroup, text: "lunch at 1?" }) as never);
    expect(calls).toEqual([]);
    await bot.handleUpdate(update({ chat: { id: 5, type: "private", first_name: "Maya" }, text: "/start" }, 2) as never);
    expect(calls).toHaveLength(1);
    expect(String(calls[0].payload.text)).toMatch(/Telegram groups/);
  });

  describe("a group with two treasuries", () => {
    const admin = { id: 5, is_bot: false, first_name: "Maya", username: "maya" };
    const OTHER = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";

    it("sends one inline button per treasury, and a tap continues the question it was sent in reply to", async () => {
      bot.api.config.use(async (_prev, method, payload) => {
        calls.push({ method, payload: payload as Record<string, unknown> });
        if (method === "sendMessage") return { ok: true, result: { message_id: 901, date: 0, chat: supergroup } } as never;
        return { ok: true, result: true } as never;
      });
      const first = await database.treasuries.get(WALLET, "mainnet");
      const second = await database.treasuries.watch({ address: OTHER, network: "devnet", kind: "wallet", label: "Ops Squad" });
      await database.telegram.link({ treasuryId: first?.id ?? "", chatId: supergroup.id, chatTitle: "Studio team", now: new Date(T0) });
      await database.telegram.link({ treasuryId: second.id, chatId: supergroup.id, chatTitle: "Studio team", now: new Date(T0 + 1000) });
      ambiguous = true;
      const question = { text: "@thresh_treasury_bot keep 30% in stablecoins", entities: [{ type: "mention", offset: 0, length: 20 }] };
      await bot.handleUpdate(update({ chat: supergroup, ...question }) as never);
      await Promise.all(work.splice(0));

      const sent = calls.find((c) => c.method === "sendMessage" && c.payload.reply_markup);
      expect(sent?.payload).toMatchObject({ text: "Which treasury?", reply_parameters: { message_id: 10 } });
      const keyboard = (sent?.payload.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard;
      expect(keyboard.map((row) => row.map((b) => b.text))).toEqual([["Studio treasury"], ["Ops Squad"]]);
      expect(keyboard[1][0].callback_data).toMatch(/^tc:[0-9a-f-]{36}:1$/);

      // The tap carries no copy of the question: it is read back from the database.
      ambiguous = false;
      calls.length = 0;
      await bot.handleUpdate({
        update_id: 20,
        callback_query: {
          id: "cb3",
          chat_instance: "x",
          from: admin,
          data: keyboard[1][0].callback_data,
          message: { message_id: 901, date: 0, chat: supergroup },
        },
      } as never);
      await Promise.all(work.splice(0));

      expect(answers.at(-1)).toBe(`${OTHER}|keep 30% in stablecoins`);
      expect(calls.find((c) => c.method === "editMessageText")?.payload).toMatchObject({ message_id: 901, text: "Asking about Ops Squad." });
      expect(calls.find((c) => c.method === "sendMessage")?.payload).toMatchObject({ text: "[Ops Squad]\nIt holds 3 coins.", reply_parameters: { message_id: 10 } });
    });
  });

  describe("proposals and taps", () => {
    const admin = { id: 5, is_bot: false, first_name: "Maya", username: "maya" };

    /** The bot's Telegram answers: Maya is the group's creator, a member is not. */
    function answerTelegram(statuses: Record<number, string>) {
      bot.api.config.use(async (_prev, method, payload) => {
        calls.push({ method, payload: payload as Record<string, unknown> });
        if (method === "getChatMember") return { ok: true, result: { status: statuses[(payload as { user_id: number }).user_id] ?? "member", user: admin } } as never;
        if (method === "sendMessage") return { ok: true, result: { message_id: 901, date: 0, chat: supergroup } } as never;
        return { ok: true, result: true } as never;
      });
    }

    it("asks Telegram who is an admin, sends Save and Cancel as an inline keyboard, and edits the message on a tap", async () => {
      answerTelegram({ 5: "creator" });
      const treasury = await database.treasuries.get(WALLET, "mainnet");
      await database.telegram.link({ treasuryId: treasury?.id ?? "", chatId: supergroup.id, chatTitle: "Studio team", now: new Date(T0) });
      proposal = { kind: "rename", label: "Ops Squad" };
      await bot.handleUpdate(update({ chat: supergroup, text: "@thresh_treasury_bot call this treasury Ops Squad", entities: [{ type: "mention", offset: 0, length: 20 }] }) as never);
      await Promise.all(work);

      const sent = calls.find((c) => c.method === "sendMessage" && c.payload.reply_markup);
      expect(calls.find((c) => c.method === "getChatMember")?.payload).toMatchObject({ chat_id: supergroup.id, user_id: 5 });
      const keyboard = (sent?.payload.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard;
      expect(keyboard[0].map((b) => b.text)).toEqual(["Save", "Cancel"]);
      expect(sent?.payload.parse_mode).toBeUndefined();

      calls.length = 0;
      await bot.handleUpdate({
        update_id: 9,
        callback_query: { id: "cb1", chat_instance: "x", from: admin, data: keyboard[0][0].callback_data, message: { message_id: 901, date: 0, chat: supergroup } },
      } as never);
      await Promise.all(work);

      expect((await database.treasuries.get(WALLET, "mainnet"))?.label).toBe("Ops Squad");
      const methods = calls.map((c) => c.method);
      expect(methods).toEqual(["getChatMember", "answerCallbackQuery", "editMessageText"]);
      expect(calls[2].payload).toMatchObject({ chat_id: supergroup.id, message_id: 901, text: 'Rename the treasury to "Ops Squad"?\n\nSaved by @maya\nTreasury renamed to "Ops Squad"' });
      expect(calls[2].payload.reply_markup).toBeUndefined();
    });

    it("edits an open mainnet vote's message with Vote and Open in Squads as url buttons (not web_app: groups refuse those)", async () => {
      answerTelegram({ 5: "creator" });
      const treasury = await database.treasuries.get(WALLET, "mainnet");
      await database.telegram.link({ treasuryId: treasury?.id ?? "", chatId: supergroup.id, chatTitle: "Studio team", now: new Date(T0) });
      const draftId = "2b7c9a51-0d2e-4f43-9b8a-5c1d2e3f4a5b";
      draftOutcome = {
        status: "already_open",
        draft: {
          draftId,
          ruleId: null,
          network: "mainnet",
          multisig: "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8",
          transactionIndex: 3,
          proposalPda: "pda",
          signature: "sig",
          explorerUrl: "https://explorer.solana.com/tx/sig",
          squadsUrl: `https://app.squads.so/squads/${WALLET}/transactions`,
          threshold: 2,
          voters: 2,
          proposal: { status: "Active", approvals: 0, rejections: 0 },
          transfer: null,
          swap: null,
          action: "swap",
          memo: null,
        },
      };
      proposal = { kind: "draft_vote", ruleId: "11111111-1111-4111-8111-111111111111", ruleText: "Keep SOL low", network: "mainnet" };
      await bot.handleUpdate(update({ chat: supergroup, text: "@thresh_treasury_bot draft a vote", entities: [{ type: "mention", offset: 0, length: 20 }] }) as never);
      await Promise.all(work);
      const sent = calls.find((c) => c.method === "sendMessage" && c.payload.reply_markup);
      const keyboard = (sent?.payload.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;

      calls.length = 0;
      await bot.handleUpdate({
        update_id: 11,
        callback_query: { id: "cb3", chat_instance: "x", from: admin, data: keyboard[0][0].callback_data, message: { message_id: 901, date: 0, chat: supergroup } },
      } as never);
      await Promise.all(work);
      const edited = calls.find((c) => c.method === "editMessageText");
      expect(edited?.payload.text).toContain("A vote for this rule is already open (proposal 3, 0 of 2 votes)");
      expect(edited?.payload.reply_markup).toEqual({
        inline_keyboard: [
          [
            { text: "Vote", url: `https://thresh.example/t/${WALLET}/votes/${draftId}` },
            { text: "Open in Squads", url: `https://app.squads.so/squads/${WALLET}/transactions` },
          ],
        ],
      });
      draftOutcome = { status: "refused", reason: "not in this test" };
    });

    it("a tap on a message the bot can no longer see just ends the spinner", async () => {
      await bot.handleUpdate({ update_id: 10, callback_query: { id: "cb2", chat_instance: "x", from: admin, data: "ta:x:s" } } as never);
      expect(calls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
    });
  });
});
