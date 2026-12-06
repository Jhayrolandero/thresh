import type { UrlButton } from "./vote-buttons";

/** What the bot needs from Telegram: send and edit messages, show "typing", answer a button tap, ask who is an admin. */
export type TelegramApi = {
  sendMessage(chatId: number, text: string, options?: { replyToMessageId?: number }): Promise<void>;
  /** A message with Save and Cancel buttons (their callback data); the sent message's id. */
  sendWithButtons(chatId: number, text: string, options: { replyToMessageId?: number; save: string; cancel: string }): Promise<number>;
  /** A message with one button per choice (label and callback data); the sent message's id. */
  sendChoices(chatId: number, text: string, options: { replyToMessageId?: number; choices: { label: string; data: string; row?: number }[] }): Promise<number>;
  /** Replaces the buttons of a message sent with sendChoices (a new page of them), keeping its text. */
  editChoices(chatId: number, messageId: number, text: string, choices: { label: string; data: string; row?: number }[]): Promise<void>;
  /** Replaces a bot message's text; its buttons become these link buttons (none: they go away). */
  editMessage(chatId: number, messageId: number, text: string, buttons?: readonly UrlButton[]): Promise<void>;
  /** Ends the button's spinner; the text shows to the person who tapped (as a pop-up with alert). */
  answerCallback(callbackId: string, text?: string, options?: { alert?: boolean }): Promise<void>;
  /** Whether the user is the group's creator or one of its administrators. Throws when Telegram can't say. */
  isAdmin(chatId: number, userId: number): Promise<boolean>;
  sendTyping(chatId: number): Promise<void>;
  /** A plain-text reply that will be deleted or edited later; the sent message's id. */
  sendPlaceholder(chatId: number, text: string, replyToMessageId: number): Promise<number>;
  deleteMessage(chatId: number, messageId: number): Promise<void>;
};
