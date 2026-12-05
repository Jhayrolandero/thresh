/**
 * Local end-to-end check of the durable Telegram bot: next dev + the real webhook route + a real workflow run
 * (Workflow's Local World), with everything outside the app replaced:
 *   - Telegram: a fake Bot API on 127.0.0.1 (TELEGRAM_API_ROOT); it records every call and answers like Telegram.
 *   - Neon: an in-process Postgres (PGlite) with the real migrations, behind a stand-in for Neon's /sql HTTP
 *     endpoint (DATABASE_HTTP_ENDPOINT), so the app's own Neon driver and repositories run unchanged. Nothing
 *     touches the shared database.
 *   - The model is the real one the env points at (getModel("fast")); the question needs no tools.
 * It posts fake Telegram updates with the secret to /api/telegram/webhook and checks:
 *   - a wrong secret gets 401;
 *   - a member's question gets 200 at once, and the run then posts the placeholder, deletes it and replies;
 *   - the same update posted again starts nothing more, also when its row looks unstarted (a crash between
 *     start() and marking it): the real hook token refuses a second run (HookConflictError);
 *   - a second question while the first runs is queued ("Queued…") and answered right after, with its own
 *     placeholder: placeholder 42, answer 42, placeholder 43, answer 43; with TELEGRAM_RUN_QUESTION_CAP=1 the
 *     first run hands it to a fresh run (continue as new);
 *   - the queue cron: starts a question whose start was lost, and tells the member of a question whose run died
 *     past the lease to ask again;
 *   - Neon state after the run: both questions finished with their text cleared, the exchanges remembered;
 *   - `workflow inspect runs` lists two answer runs (the first and its fresh run), both completed.
 * Prints no secret. Stops next dev when done.
 * Run: pnpm e2e:telegram-webhook [--port=4793]
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "@/features/treasury/data/db/schema";
import { telegramAnswerProgress, telegramChatTurns, telegramQuestions } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import { LOST_LINE, PLACEHOLDER_LINE, QUEUED_LINE } from "@/features/telegram/domain/copy";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const APP_PORT = Number(arg("port") ?? 4793);
const TELEGRAM_PORT = APP_PORT + 1;
const SQL_PORT = APP_PORT + 2;
const SECRET = "e2e_webhook_secret";
const CRON = "e2e_cron_secret";
const BOT = { id: 4242, username: "thresh_test_bot" };
const TOKEN = `${BOT.id}:E2E-FAKE-TOKEN`;
const CHAT = -1004242424242;
const OTHER_CHAT = -1004343434343;
const DEVNET_VAULT = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";

let failures = 0;
function check(ok: boolean, what: string) {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failures += 1;
}

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => resolve(body));
  });

const listen = (server: Server, port: number) => new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));

/** Every Postgres type's text as is: the Neon driver parses rows itself from their type ids. */
const RAW_TEXT: Record<number, (value: string) => string> = Object.fromEntries(Array.from({ length: 5000 }, (_, oid) => [oid, (value: string) => value]));

/** A stand-in for Neon's SQL-over-HTTP endpoint on PGlite: { query, params } or { queries: [...] } in, rows as text out. */
function neonShim(pg: PGlite): Server {
  type Query = { query: string; params: unknown[] };
  const run = async (q: Query, on: Pick<PGlite, "query"> = pg) => {
    const result = await on.query(q.query, q.params as never[], { rowMode: "array", parsers: RAW_TEXT });
    return { fields: result.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })), rows: result.rows, command: (result as { command?: string }).command ?? "", rowCount: result.affectedRows ?? result.rows.length };
  };
  return createServer(async (req, res) => {
    const body = JSON.parse(await readBody(req)) as Query | { queries: Query[] };
    try {
      const out = "queries" in body ? { results: await pg.transaction(async (tx) => Promise.all(body.queries.map((q) => run(q, tx)))) } : await run(body);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
    } catch (error) {
      const e = error as { message?: string; code?: string; detail?: string; constraint?: string; table?: string };
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ message: e.message, code: e.code, detail: e.detail, constraint: e.constraint, table: e.table }));
    }
  });
}

type Call = { method: string; payload: Record<string, unknown>; at: number };

/** A fake Telegram Bot API: records each call and answers with what Telegram would. */
function fakeTelegram(calls: Call[]): Server {
  let nextMessageId = 5000;
  return createServer(async (req, res) => {
    const method = (req.url ?? "").split("/").pop() ?? "";
    const raw = await readBody(req);
    const payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    calls.push({ method, payload, at: Date.now() });
    const chat = { id: payload.chat_id, type: "supergroup", title: "E2E group" };
    const results: Record<string, unknown> = {
      getMe: { id: BOT.id, is_bot: true, first_name: "Thresh Test", username: BOT.username, can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false },
      sendMessage: { message_id: nextMessageId++, date: Math.floor(Date.now() / 1000), chat, text: payload.text },
      editMessageText: { message_id: payload.message_id, date: 0, chat, text: payload.text },
      getChatMember: { status: "administrator", user: { id: 501, is_bot: false, first_name: "Maya" } },
    };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result: results[method] ?? true }));
  });
}

/** A member's message @mentioning the bot, as Telegram sends it. */
const mention = (updateId: number, messageId: number, text: string) => ({
  update_id: updateId,
  message: {
    message_id: messageId,
    date: Math.floor(Date.now() / 1000),
    chat: { id: CHAT, type: "supergroup", title: "E2E group" },
    from: { id: 501, is_bot: false, first_name: "Maya", username: "maya" },
    text: `@${BOT.username} ${text}`,
    entities: [{ type: "mention", offset: 0, length: BOT.username.length + 1 }],
  },
});

const postUpdate = (update: unknown, secret = SECRET) =>
  fetch(`http://127.0.0.1:${APP_PORT}/api/telegram/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify(update) });

async function waitFor(what: string, test: () => boolean | Promise<boolean>, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await test()) return true;
    await sleep(500);
  }
  console.log(`timed out waiting for ${what}`);
  return false;
}

function startNext(): ChildProcess {
  const env = {
    ...process.env,
    PORT: String(APP_PORT),
    DATABASE_URL: "postgresql://e2e:e2e@e2e.local/e2e",
    DATABASE_HTTP_ENDPOINT: `http://127.0.0.1:${SQL_PORT}/sql`,
    TELEGRAM_API_ROOT: `http://127.0.0.1:${TELEGRAM_PORT}`,
    DEV_BOT_TOKEN: TOKEN,
    // Never the real bot: overrides whatever .env holds.
    TELEGRAM_BOT_TOKEN: "0:NOT-USED",
    TELEGRAM_WEBHOOK_SECRET: SECRET,
    CRON_SECRET: CRON,
    // One question per run: the second question goes to a fresh run (continue as new).
    TELEGRAM_RUN_QUESTION_CAP: "1",
    VERCEL: "",
    VERCEL_ENV: "",
  };
  const child = spawn("node_modules/.bin/next", ["dev", "-p", String(APP_PORT)], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const lines: string[] = [];
  const keep = (chunk: Buffer) => lines.push(...chunk.toString().split("\n").filter(Boolean));
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  return Object.assign(child, { lines });
}

const runCli = (args: string[]) =>
  new Promise<string>((resolve) => {
    const child = spawn("node_modules/.bin/workflow", args, { env: process.env });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    child.on("close", () => resolve(out));
  });

async function main() {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const treasury = await new TreasuryRepository(db).watch({ address: DEVNET_VAULT, network: "devnet", kind: "squads_vault", label: "E2E treasury" });
  await new TelegramRepository(db).link({ treasuryId: treasury.id, chatId: CHAT, chatTitle: "E2E group", now: new Date() });

  const calls: Call[] = [];
  const sqlServer = neonShim(pg);
  const telegramServer = fakeTelegram(calls);
  await Promise.all([listen(sqlServer, SQL_PORT), listen(telegramServer, TELEGRAM_PORT)]);

  const next = startNext() as ChildProcess & { lines: string[] };
  try {
    const up = await waitFor("next dev", async () => (await fetch(`http://127.0.0.1:${APP_PORT}/api/telegram/webhook`, { method: "POST" }).catch(() => null))?.status === 401, 120_000);
    if (!up) throw new Error("next dev did not start");

    check((await postUpdate(mention(1, 1, "hi"), "wrong")).status === 401, "a wrong secret gets 401");

    const t0 = Date.now();
    const first = await postUpdate(mention(812, 42, "say hello to the group in one short sentence"));
    const firstMs = Date.now() - t0;
    check(first.status === 200, `the question gets 200 (in ${firstMs} ms, the route's first compile included)`);
    const again = await postUpdate(mention(812, 42, "say hello to the group in one short sentence"));
    check(again.status === 200, "the same update posted again gets 200");
    const second = await postUpdate(mention(813, 43, "now say goodbye in one short sentence"));
    check(second.status === 200, "a second question while the first runs gets 200");
    // A crash between start() and marking the run started: the row looks unstarted, so a resend starts it
    // again; the live run's hook token must refuse that (HookConflictError), leaving one run.
    await db.execute(sql`update telegram_questions set dispatched_at = null where question_key = ${`${CHAT}:812`}`);
    const resent = await postUpdate(mention(812, 42, "say hello to the group in one short sentence"));
    check(resent.status === 200, "a resend of a question whose run looks unstarted gets 200");
    // Marked started again: the resend did call start() (and, with no extra run in the end, the live run's token refused it).
    const [afterResend] = await db.select().from(telegramQuestions).where(eq(telegramQuestions.questionKey, `${CHAT}:812`));
    check(afterResend?.dispatchedAt !== null && afterResend?.dispatchedAt !== undefined, "the resend tried to start the question again");

    const repliesTo = (messageId: number) => calls.filter((c) => c.method === "sendMessage" && (c.payload.reply_parameters as { message_id?: number } | undefined)?.message_id === messageId);
    const answersTo = (messageId: number) => repliesTo(messageId).filter((c) => c.payload.text !== PLACEHOLDER_LINE && c.payload.text !== QUEUED_LINE);
    const answered = await waitFor("both answers", () => answersTo(42).length > 0 && answersTo(43).length > 0, 180_000);
    check(answered, "the run answered both questions");
    await sleep(3_000);

    const placeholders = (messageId: number) => repliesTo(messageId).filter((c) => c.payload.text === PLACEHOLDER_LINE);
    check(placeholders(42).length === 1 && placeholders(43).length === 1, "one placeholder per question");
    check(answersTo(42).length === 1, "one answer to the first question, though its update came three times");
    check(answersTo(43).length === 1, "one answer to the second question");
    check(repliesTo(43)[0]?.payload.text === QUEUED_LINE, "the second question was told it is queued");
    const order = calls
      .filter((c) => c.method === "sendMessage" && c.payload.text !== QUEUED_LINE)
      .map((c) => `${c.payload.text === PLACEHOLDER_LINE ? "placeholder" : "answer"} ${(c.payload.reply_parameters as { message_id?: number } | undefined)?.message_id}`);
    check(order.join(", ") === "placeholder 42, answer 42, placeholder 43, answer 43", `in order, one at a time: ${order.join(", ")}`);
    check(calls.filter((c) => c.method === "deleteMessage").length === 2, "both placeholders were deleted");

    const questions = await db.select().from(telegramQuestions);
    check(questions.length === 2 && questions.every((q) => q.finishedAt && q.job === null), "Neon: both questions finished, their text cleared");
    const turns = await db.select().from(telegramChatTurns);
    check(turns.length === 4 && turns[0].role === "user", "Neon: both exchanges are remembered");
    const progress = await db.select().from(telegramAnswerProgress);
    check(progress.length === 2 && progress.every((p) => p.delivered && p.cleared === "deleted"), "Neon: both progress rows say cleared and delivered");

    console.log("\nTelegram calls (method: text):");
    for (const c of calls) console.log(`  ${c.method}${typeof c.payload.text === "string" ? `: ${c.payload.text.slice(0, 120).replace(/\n/g, " ")}` : ""}`);

    const runs = await runCli(["inspect", "runs", "--limit", "5"]);
    console.log(`\nworkflow inspect runs:\n${runs.split("\n").filter((l) => /answerQuestion|runId|----/.test(l)).join("\n")}`);
    // The CLI cuts long names ("answerQuestionWorkfl...").
    // Local World keeps runs from earlier e2e runs: count only the ones started since this one began.
    const startedAt = (line: string) => Date.parse(`${/(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d+)/.exec(line)?.slice(1).join("T")}Z`);
    const answerRuns = runs.split("\n").filter((l) => /answerQuestionWorkf/.test(l) && startedAt(l) >= t0 - 1_000);
    check(answerRuns.length === 2 && answerRuns.every((l) => /\s+C\b/.test(l)), `workflow inspect runs: the run and the fresh run it handed the second question to, both completed (${answerRuns.length})`);
    // The cron backstop: a question taken a minute ago whose start was lost (no resend came), in a quiet chat.
    const lost = { key: `${CHAT}:900`, chatId: CHAT, messageId: 44, text: "say thanks in one short sentence", from: { id: 501, name: "Maya", username: "maya" } };
    const minuteAgo = new Date(Date.now() - 60_000);
    await db.insert(telegramQuestions).values({ chatId: CHAT, questionKey: lost.key, receivedAt: minuteAgo, runningSince: minuteAgo, job: lost });
    // And, in another chat, a question whose run died mid-answer 11 minutes ago (claimed, never finished).
    const deadAt = new Date(Date.now() - 11 * 60_000);
    const dead = { key: `${OTHER_CHAT}:901`, chatId: OTHER_CHAT, messageId: 46, text: "what was that?" };
    await db.insert(telegramQuestions).values({ chatId: OTHER_CHAT, questionKey: dead.key, receivedAt: deadAt, runningSince: deadAt, dispatchedAt: deadAt, owner: "step_dead", job: dead });
    const cronUrl = `http://127.0.0.1:${APP_PORT}/api/cron/telegram-queue`;
    check((await fetch(cronUrl, { headers: { authorization: "Bearer wrong" } })).status === 401, "the queue cron refuses a wrong secret");
    const pass = (await (await fetch(cronUrl, { headers: { authorization: `Bearer ${CRON}` } })).json()) as { started?: number; told?: number };
    check(pass.started === 1 && pass.told === 1, `the queue cron started the lost start and told the dead run's member (${JSON.stringify(pass)})`);
    const toldDead = calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === OTHER_CHAT);
    check(toldDead.length === 1 && toldDead[0].payload.text === LOST_LINE, "the dead run's member got the 'lost track' line, once");
    check(await waitFor("the cron's answer", () => answersTo(44).length === 1, 120_000), "the lost question was answered");

    const runId = /(wrun_[0-9A-Z]+)/.exec(await runCli(["inspect", "runs", "--limit", "1", "--json"]))?.[1];
    if (runId) {
      const steps = await runCli(["inspect", "steps", "--runId", runId]);
      console.log(`\nworkflow inspect steps (${runId}):\n${steps.split("\n").filter((l) => /Step|step|----/.test(l)).join("\n")}`);
    }
  } finally {
    if (next.pid) {
      try {
        process.kill(-next.pid, "SIGTERM");
      } catch {
        // already gone
      }
    }
    sqlServer.close();
    telegramServer.close();
    await pg.close();
    if (failures > 0) console.log(`\nnext dev's last lines:\n${next.lines.slice(-30).join("\n")}`);
  }
  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
