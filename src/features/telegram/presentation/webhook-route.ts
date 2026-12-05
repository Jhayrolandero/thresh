import { timingSafeEqual } from "node:crypto";

import type { Update } from "grammy/types";
import { HookConflictError } from "workflow/errors";

import { classifyTelegramError } from "../domain/telegram-error";
import type { IncomingCallback, IncomingMessage } from "../domain/telegram-message";
import { toCallback, toIncoming, type BotHandlers } from "./create-bot";

/** Telegram's header carrying the setWebhook secret_token (TG-API setWebhook). */
export const SECRET_HEADER = "x-telegram-bot-api-secret-token";

const NO_STORE = { "cache-control": "no-store" };

/** Compares without leaking where two secrets differ. */
function sameSecret(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WebhookDeps = {
  /** TELEGRAM_WEBHOOK_SECRET (see readWebhookSecret); null: every request is refused. */
  secret: string | null;
  /** The message and tap handlers (built once per instance; they hand questions and Saves to workflow runs). */
  handlers: () => Promise<BotHandlers>;
  /** Where a handler failure is noted (its name only, or the message of our own config errors). */
  log?: (line: string) => void;
};

/**
 * A start that Telegram's resend (or anything else) already made is not an error: the hook token admits
 * one run per question (docs: foundations/idempotency, "Start a run once per key"), so a duplicate start
 * throws HookConflictError and runs nothing.
 */
export function startOnce<T>(start: (job: T) => Promise<unknown>): (job: T) => Promise<void> {
  return async (job) => {
    try {
      await start(job);
    } catch (error) {
      if (HookConflictError.is(error)) return;
      throw error;
    }
  };
}

/** Our own config errors ("DEV_BOT_TOKEN is not set") name a variable, never a value: logged as they are. Anything else: its name only. */
const CONFIG_ERROR = /^[A-Z_]+ is not set$/;
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  return CONFIG_ERROR.test(error.message) ? error.message : error.name;
}

const ok = () => Response.json({ ok: true }, { headers: NO_STORE });
const tryAgain = () => Response.json({ error: "try again" }, { status: 500, headers: NO_STORE });

/**
 * POST /api/telegram/webhook: one Telegram update. The secret header must match TELEGRAM_WEBHOOK_SECRET
 * (constant time), else 401 and nothing is read. A text message or a button tap goes to the bot's handlers,
 * which do only quick work (database, a reply, the start of a workflow run: no model call), so Telegram gets
 * its 200 fast; every other update is acknowledged and ignored.
 *
 * Failures (review, 2026-12-05): a database or start failure before the question was started answers 500, so
 * Telegram sends the update again (and the resend starts the question: see handle-message). A Telegram 4xx
 * (the bot was removed, a message is gone) answers 200: resending would fail the same way, and Telegram holds
 * the bot's later updates behind a failing one. Once a question is started nothing answers 5xx.
 */
export async function handleTelegramWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
  const given = request.headers.get(SECRET_HEADER);
  if (!deps.secret || !given || !sameSecret(given, deps.secret)) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });

  let update: Update;
  try {
    update = (await request.json()) as Update;
  } catch {
    return Response.json({ error: "not a Telegram update" }, { status: 400, headers: NO_STORE });
  }
  if (typeof update?.update_id !== "number") return Response.json({ error: "not a Telegram update" }, { status: 400, headers: NO_STORE });

  const log = deps.log ?? console.error;
  // Read the update first: one we can't read will not read better when resent.
  let work: { message: IncomingMessage } | { callback: IncomingCallback } | null;
  try {
    if (update.message && typeof update.message.text === "string") work = { message: toIncoming(update.message as Parameters<typeof toIncoming>[0], update.update_id) };
    else if (update.callback_query?.data !== undefined) {
      // A tap on a message too old for the bot to see: nothing to do (the spinner ends on its own).
      const callback = toCallback(update.callback_query as Parameters<typeof toCallback>[0], update.update_id);
      work = callback ? { callback } : null;
    } else work = null;
  } catch (error) {
    log(`telegram webhook: unreadable update (${describeError(error)})`);
    return ok();
  }
  if (!work) return ok();

  let handlers: BotHandlers;
  try {
    handlers = await deps.handlers();
  } catch (error) {
    // Our side (config, database, getMe): worth Telegram's resend.
    log(`telegram webhook: handlers unavailable (${describeError(error)})`);
    return tryAgain();
  }
  try {
    if ("message" in work) await handlers.message(work.message);
    else await handlers.callback(work.callback);
  } catch (error) {
    log(`telegram webhook: update failed (${describeError(error)})`);
    return classifyTelegramError(error).kind === "give up" ? ok() : tryAgain();
  }
  return ok();
}
