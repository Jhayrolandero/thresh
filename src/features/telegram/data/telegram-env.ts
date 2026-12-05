import "server-only";

import { BOT_USERNAME_DEFAULT } from "../domain/copy";

type Env = Record<string, string | undefined>;

/** The token is a secret: never log it or put it in an error message. Read at use time so dotenv can load first. */
export function readBotToken(env: Env = process.env): string {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  return token;
}

/**
 * TELEGRAM_MINIAPP_URL: the Mini App link registered in BotFather
 * (https://t.me/<bot>/<app>); the Vote button then opens it on the draft.
 * Null when unset or not a t.me link. Not a secret.
 */
export function readMiniAppUrl(env: Env = process.env): string | null {
  const value = env.TELEGRAM_MINIAPP_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "t.me" && url.pathname.split("/").filter(Boolean).length === 2 ? `https://t.me${url.pathname.replace(/\/+$/, "")}` : null;
  } catch {
    return null;
  }
}

/** The bot's public @name (no @), used in the add-to-group link. Not a secret. */
export function readBotUsername(env: Env = process.env): string {
  return (env.TELEGRAM_BOT_USERNAME?.trim() || BOT_USERNAME_DEFAULT).replace(/^@/, "");
}
