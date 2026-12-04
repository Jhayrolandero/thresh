import "server-only";

import { BOT_USERNAME_DEFAULT } from "../domain/copy";

type Env = Record<string, string | undefined>;

/** The token is a secret: never log it or put it in an error message. Read at use time so dotenv can load first. */
export function readBotToken(env: Env = process.env): string {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  return token;
}

/** The bot's public @name (no @), used in the add-to-group link. Not a secret. */
export function readBotUsername(env: Env = process.env): string {
  return (env.TELEGRAM_BOT_USERNAME?.trim() || BOT_USERNAME_DEFAULT).replace(/^@/, "");
}
