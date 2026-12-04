/** Just what the bot reads of a Telegram message: no grammY types, so a webhook can feed it too. */
export type ChatKind = "private" | "group" | "supergroup" | "channel";

export type MessageEntity = { type: string; offset: number; length: number; userId?: number };

export type IncomingMessage = {
  chatId: number;
  chatKind: ChatKind;
  chatTitle?: string;
  messageId: number;
  text: string;
  entities: readonly MessageEntity[];
  /** The message this one answers, when it is a reply. */
  replyTo?: { fromUserId?: number; text?: string };
};

export type BotIdentity = { id: number; username: string };

export const isGroupChat = (kind: ChatKind) => kind === "group" || kind === "supergroup";

/** A member asked the bot: they @mentioned it, or replied to one of its messages. */
export function isAddressedToBot(message: IncomingMessage, bot: BotIdentity): boolean {
  if (message.replyTo?.fromUserId === bot.id) return true;
  const handle = `@${bot.username}`.toLowerCase();
  return message.entities.some((entity) => {
    if (entity.type === "text_mention") return entity.userId === bot.id;
    if (entity.type !== "mention") return false;
    return message.text.slice(entity.offset, entity.offset + entity.length).toLowerCase() === handle;
  });
}

/** The question without the @mention of the bot. */
export function stripMention(text: string, botUsername: string): string {
  const handle = new RegExp(`@${botUsername}\\b`, "gi");
  return text.replace(handle, " ").replace(/\s+/g, " ").trim();
}

export type Command = { name: string; arg: string };

/** "/link 7GK2-4821" or "/start@thresh_treasury_bot 7GK2-4821"; null for plain text or a command for another bot. */
export function parseCommand(text: string, botUsername: string): Command | null {
  const match = /^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  const [, name, target, arg] = match;
  if (target && target.toLowerCase() !== botUsername.toLowerCase()) return null;
  return { name: name.toLowerCase(), arg: (arg ?? "").trim() };
}
