import "server-only";

import { BOT_USERNAME_DEFAULT } from "../domain/copy";

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The token is a secret: never log it or put it in an error message. Read at use time so dotenv can load first. */
export function readBotToken(env: Env = process.env): string {
  return required(env, "TELEGRAM_BOT_TOKEN");
}

/**
 * The dev bot's token (@thresh_test_bot, DEV_BOT_TOKEN): pnpm bot polls with it and nothing else, so a local
 * run can never take the production bot's updates or remove its webhook (user, 2026-12-05).
 */
export function readDevBotToken(env: Env = process.env): string {
  return required(env, "DEV_BOT_TOKEN");
}

/**
 * The bot that every deployed sender speaks as: answers (webhook route, workflow steps, the queue cron) and the
 * watch loop's alerts. TELEGRAM_BOT_TOKEN only on Vercel's production deployment (VERCEL_ENV=production),
 * DEV_BOT_TOKEN everywhere else (preview deployments, local next dev and scripts), so nothing but production ever
 * posts to real groups as the production bot; a preview without DEV_BOT_TOKEN fails loudly (review, 2026-12-05).
 */
export function readSendingBotToken(env: Env = process.env): string {
  return env.VERCEL_ENV === "production" ? readBotToken(env) : readDevBotToken(env);
}

/** Questions one workflow run answers before it hands the chat's queue to a fresh run (see answer-workflow). */
export const RUN_QUESTION_CAP_DEFAULT = 25;

/**
 * TELEGRAM_RUN_QUESTION_CAP: that number, 1-100; unset or anything else: 25. Only the local e2e sets it (to 1, to
 * exercise the hand-off); leave it unset everywhere real.
 */
export function readRunQuestionCap(env: Env = process.env): number {
  const value = Number(env.TELEGRAM_RUN_QUESTION_CAP?.trim());
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : RUN_QUESTION_CAP_DEFAULT;
}

/** Telegram's rule for secret_token (TG-API setWebhook): 1-256 characters, A-Z a-z 0-9 _ -. */
const SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

/**
 * TELEGRAM_WEBHOOK_SECRET: the secret_token given to setWebhook, which Telegram sends back in the
 * X-Telegram-Bot-Api-Secret-Token header. Null when unset or not in Telegram's alphabet: then the webhook
 * refuses every request. A secret: never log it.
 */
export function readWebhookSecret(env: Env = process.env): string | null {
  const value = env.TELEGRAM_WEBHOOK_SECRET?.trim();
  return value && SECRET_PATTERN.test(value) ? value : null;
}

const httpUrl = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? trimmed.replace(/\/+$/, "") : undefined;
  } catch {
    return undefined;
  }
};

/** TELEGRAM_API_ROOT: where Bot API calls go instead of https://api.telegram.org (the local e2e's fake Telegram). Empty everywhere real. */
export function readTelegramApiRoot(env: Env = process.env): string | undefined {
  return httpUrl(env.TELEGRAM_API_ROOT);
}

/**
 * TELEGRAM_POLL_FORWARD_URL: pnpm bot posts each update it polls to this webhook URL (a local next dev, e.g.
 * http://localhost:3100/api/telegram/webhook), so local questions go through the same route and workflow as
 * on Vercel. Unset, or the server does not answer: pnpm bot handles the update itself.
 */
export function readPollForwardUrl(env: Env = process.env): string | undefined {
  return httpUrl(env.TELEGRAM_POLL_FORWARD_URL);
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
