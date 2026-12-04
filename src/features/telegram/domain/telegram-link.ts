/** A treasury's Telegram group. One per treasury. */
export type TelegramLink = {
  treasuryId: string;
  /** Telegram chat id: negative for groups and supergroups. */
  chatId: number;
  chatTitle: string;
  linkedAt: Date;
};
