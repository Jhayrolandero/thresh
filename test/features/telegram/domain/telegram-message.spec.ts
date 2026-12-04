import { describe, expect, it } from "vitest";

import { isAddressedToBot, parseCommand, stripMention, type IncomingMessage } from "@/features/telegram/domain/telegram-message";

const BOT = { id: 777, username: "thresh_treasury_bot" };

const message = (over: Partial<IncomingMessage>): IncomingMessage => ({
  chatId: -100,
  chatKind: "supergroup",
  messageId: 1,
  text: "hello",
  entities: [],
  ...over,
});

describe("isAddressedToBot", () => {
  it("true for an @mention of the bot, in any case", () => {
    const text = "hey @Thresh_Treasury_Bot what do we hold?";
    expect(isAddressedToBot(message({ text, entities: [{ type: "mention", offset: 4, length: 20 }] }), BOT)).toBe(true);
  });

  it("false for a mention of someone else, or the bot's name in plain text", () => {
    const text = "@maya what do we hold?";
    expect(isAddressedToBot(message({ text, entities: [{ type: "mention", offset: 0, length: 5 }] }), BOT)).toBe(false);
    expect(isAddressedToBot(message({ text: "thresh_treasury_bot what do we hold?" }), BOT)).toBe(false);
  });

  it("true for a text mention of the bot's id, false for another user's", () => {
    const entity = (userId: number) => [{ type: "text_mention", offset: 0, length: 5, userId }];
    expect(isAddressedToBot(message({ entities: entity(777) }), BOT)).toBe(true);
    expect(isAddressedToBot(message({ entities: entity(12) }), BOT)).toBe(false);
  });

  it("true for a reply to a message of the bot, false for a reply to a person", () => {
    expect(isAddressedToBot(message({ replyTo: { fromUserId: 777 } }), BOT)).toBe(true);
    expect(isAddressedToBot(message({ replyTo: { fromUserId: 12 } }), BOT)).toBe(false);
  });
});

describe("stripMention", () => {
  it("removes the bot's @mention and tidies spaces, keeping other mentions", () => {
    expect(stripMention("@thresh_treasury_bot  what do we hold, @maya?", BOT.username)).toBe("what do we hold, @maya?");
    expect(stripMention("what do we hold @Thresh_Treasury_Bot", BOT.username)).toBe("what do we hold");
  });

  it("does not cut a longer name that starts with the bot's", () => {
    expect(stripMention("@thresh_treasury_bot_two hi", BOT.username)).toBe("@thresh_treasury_bot_two hi");
  });
});

describe("parseCommand", () => {
  it("reads /link and /start with their argument, with or without @bot", () => {
    expect(parseCommand("/link 7GK2-4821", BOT.username)).toEqual({ name: "link", arg: "7GK2-4821" });
    expect(parseCommand("/start@thresh_treasury_bot 7GK2-4821", BOT.username)).toEqual({ name: "start", arg: "7GK2-4821" });
    expect(parseCommand("/LINK@Thresh_Treasury_Bot", BOT.username)).toEqual({ name: "link", arg: "" });
  });

  it("null for plain text and for a command aimed at another bot", () => {
    expect(parseCommand("link 7GK2-4821", BOT.username)).toBeNull();
    expect(parseCommand("/link@other_bot 7GK2-4821", BOT.username)).toBeNull();
  });
});
