import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import { createBot } from "@/features/telegram/presentation/create-bot";

import { HOOK_TIMEOUT_MS, T0, WALLET, testDatabase } from "../application/fakes";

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

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    await database.treasuries.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Studio treasury" });
    calls = [];
    work = [];
    answers = [];
    bot = createBot("123:TEST-TOKEN", {
      botInfo: BOT_INFO as never,
      build: (api, identity) =>
        createMessageHandler({
          bot: identity,
          api,
          telegram: database.telegram,
          treasuries: database.treasuries,
          ask: async ({ text, treasury }) => {
            answers.push(`${treasury.address}|${text}`);
            return "It holds 3 coins.";
          },
          limiter: createChatLimiter({ now: () => T0 }),
          now: () => T0,
          background: (w) => work.push(w),
        }),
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

    expect(await database.telegram.findByChat(supergroup.id)).toMatchObject({ chatTitle: "Studio team" });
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
});
