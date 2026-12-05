/** A treasury's Telegram group. One group per treasury; a group may follow several treasuries. */
export type TelegramLink = {
  treasuryId: string;
  /** Telegram chat id: negative for groups and supergroups. */
  chatId: number;
  chatTitle: string;
  linkedAt: Date;
};
