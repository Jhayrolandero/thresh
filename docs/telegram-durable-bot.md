# Durable Telegram bot (webhook + Vercel Workflow + Neon)

Status: built 2026-12-05 on branch feat/durable-telegram; review fixes and the queue added the same day. Research:
docs/research/vercel-workflow-telegram.md ("Workflow research") and docs/research/free-cron.md. Source tags:
**user** = the approved design or a later user decision (2026-12-05); **review** = the code review of 2026-12-05,
relayed by the coordinator; **Workflow docs** / **TG-API** / **grammY** = the cited primary source; **our choice** =
decided while building, not approved; **to confirm** = suggestion waiting for approval.

## Flow

```
Telegram ──POST /api/telegram/webhook──▶ route: secret check → read update → handler
                                          ├─ /link, private chat, not addressed, empty, hourly limit: answered inline (no model)
                                          ├─ question: admit into the chat's queue (Neon) → start the chat's current question if no run has it
                                          └─ button tap: inline (Cancel, pick treasury, More…); Save → start(saveActionWorkflow)
answerQuestionWorkflow(first question), per question:
   claimTurnStep → startPlaceholderStep → runAgentStep → deliverStep → cleanupStep
   (any failure before cleanup: sendFailureStep; cleanup hands back the chat's next queued question → loop)
GET /api/cron/telegram-queue (cron-job.org): backstop, starts what no run has in chats that went quiet
```

Code (all under `src/features/telegram/` unless a path says otherwise): route `src/app/api/telegram/webhook/route.ts`;
handler `presentation/webhook-route.ts`; admission `application/handle-message.ts`; the steps
`application/answer-question.ts` (pure, injected deps), `application/answer-steps.ts` (retry rules),
`application/answer-workflow.ts` (`"use workflow"` / `"use step"` wrappers), `application/save-workflow.ts`; queue and
guard `data/chat-question-repository.ts` (contract: `domain/chat-limiter.ts`); backstop
`presentation/queue-cron-route.ts` and `src/app/api/cron/telegram-queue/route.ts`.

## Rules

### Webhook route
- Verify `X-Telegram-Bot-Api-Secret-Token` against `TELEGRAM_WEBHOOK_SECRET` with a constant-time compare; 401
  otherwise, and 401 for everyone when the variable is unset or not in Telegram's alphabet (user; header and
  alphabet: TG-API setWebhook).
- Parse the Update; only `message` with text and `callback_query` with data are handled; anything else gets 200 and
  is ignored (user; the same updates as `allowed_updates`). An update that can't be read gets 200 too: a resend reads
  no better (review).
- No LLM work in the route: a question is admitted and, when it is the chat's turn, handed to `start()` (user;
  "start() returns immediately after enqueuing": Workflow docs, api-reference/workflow-api/start). Final local e2e: the first
  question's 200 came in 89 ms, the route's first compile included.
- Status codes (review):
  - 500 when something on our side fails before the question is started: the handlers can't be built (config,
    database, getMe), the database fails, or `start()` fails. Telegram then sends the update again, and the resend
    starts the question (see "Nothing lost" below). A Telegram 429 or 5xx on a reply also gets 500.
  - 200 for a Telegram 4xx (the bot was removed, a message is gone): a resend would fail the same way, and Telegram
    holds the bot's later updates behind a failing one (grammY, advanced/deployment).
  - Once a question's run is started nothing turns into a 5xx: marking it started and the "Queued" line are best
    effort.
  - Errors are logged by name only; our own config errors (`/^[A-Z_]+ is not set$/`, e.g. "DEV_BOT_TOKEN is not set")
    are logged as they are, since they name a variable and never a value (review).
- Risk of the 500s: while our side keeps failing, Telegram retries and holds the bot's other updates behind it
  (`pending_update_count` grows in `pnpm telegram:webhook info`).

### One answer per question: the Neon row is the main guard
- `telegram_questions.question_key` ("<chat id>:<update_id>") is unique: the same update admitted twice is a
  "duplicate" and starts nothing new. This is the main dedup guard; rows are kept 2 days after they finish, because
  Telegram keeps an undelivered update at most 24 hours (TG-API, "Getting updates"; 2 days: our choice) (user; review).
- The hook token `tg:update:<key>` on `start()` only guards while that run is live: it refuses a second run for the
  same question (a `HookConflictError`, ignored) (user; Workflow docs, foundations/idempotency). No `minRetention`: the
  token is released when the run ends, and the Neon row above is what guards after that (user, 2026-12-05). A run
  that took over queued questions holds only its first question's token.
- Every question is claimed by its run before anything is sent: `claimTurnStep` sets `owner` to its step id
  (`getStepMetadata().stepId`, stable across its retries) only if no other step holds it. A run that loses the claim
  stops at once, without cleanup. This is what keeps two runs (a duplicate start, a recovery start racing a slow run)
  from answering the same question (our choice).
- update_id is matched exactly, never as a "highest seen" watermark: ids can restart at random after a week of
  silence (TG-API, Update).
- Hook tokens hold ids only, never chat text: they are stored unencrypted (Workflow research, section 5).

### Per-chat queue and rate limit (Neon)
- One answer at a time per chat; a question that arrives while another is being answered is **queued** and answered
  right after, in arrival order, with its own placeholder (user, 2026-12-05: "queue, don't drop"; replaces the old
  "Still working on the last question" line). The member gets "Queued. Thresh will get to this right after the
  current question." once (user: optional short acknowledgement).
- At most 20 questions an hour per chat, queued ones included; the 21st gets the hourly line and is not taken (user:
  keep the 20/hour limit; the number was the polling bot's).
- Admission is one `INSERT ... SELECT ... ON CONFLICT DO NOTHING`: it runs now (`running_since` set) only if the chat
  has no unfinished question, else it is queued; a partial unique index allows one running unfinished row per chat,
  and `seq` (identity) is the arrival order. Two questions racing for an idle chat: one wins the index, the other is
  inserted again as queued. The Neon HTTP driver has no transactions, so each statement decides on its own (our choice).
- Hand-off: `cleanupStep` finishes the question and takes over the chat's oldest queued question in one UPDATE
  (`handed_from` = the finished question's key, so a retried cleanup gets the same one back, also when the retry runs
  at the same moment as the first attempt), and the same run answers it next.
- Concurrency (review, 2026-12-05): the promoting UPDATE checks `running_since is null and finished_at is null` on the
  row itself as well as in its subselect, because under READ COMMITTED a waiting UPDATE re-checks only the target
  row's conditions; so two promotes never take the same row, and the partial unique index keeps it to one running row
  per chat. The PGlite specs run on one connection; `pnpm race:telegram-queue` checks the invariants (one running per
  chat, nothing handed out twice or lost, arrival order, one claim, lost told once) against real Neon with concurrent
  HTTP requests and fake chat ids in a reserved range (-9 000 000 000 000 to -9 000 000 999 999), deleting its rows
  after. Run it once migration 0015 is applied (not run yet). The webhook only starts a run when the chat's current question has none (our choice: one start per chat
  turn instead of one per message, so `start()` stays in route files; the coordinator allowed "an equivalent durable
  mechanism").
- Nothing lost (user: must survive a crash; review: "a crash between admit and start() can't lose the question"):
  - Start failed or crashed after admission: the row is running but not dispatched. Telegram's resend (after the 500)
    arrives as a duplicate, and the handler starts it then; so does any later message in that chat, and the cron
    backstop.
  - A run died while answering (its claim is set) and the 10-minute lease passed: the question is closed and never
    answered again (it may already have been answered). Its member gets "Thresh lost track of this question. Please
    ask again." in reply to their message, in place of a placeholder left behind, then the next queued question gets
    the turn (review, 2026-12-05). Nothing is sent if the dead run's answer already reached the chat (the progress
    row's `delivered` flag).
  - Lost notices are **at most once** (review, 2026-12-05): `takeLost` is one UPDATE that clears the kept question as
    it returns it, so two callers racing (the next message and the cron) never both get it, and nobody gets it twice.
    The price: if the process dies between that UPDATE and the Telegram send, or the send fails, the member gets no
    line at all. We chose that over "at least once", which could post the line twice.
  - A run was dispatched but never began (no claim) and the lease passed: the question is offered again with a fresh
    lease (`running_since` reset), so the run that now claims it is not taken for dead on the next look (review).
  - The lease is checked on the next admission in that chat and by the cron backstop.
- Cron backstop: `GET /api/cron/telegram-queue` with `Authorization: Bearer <CRON_SECRET>`, its own cron-job.org job
  every 5 minutes (user, 2026-12-05). It looks at chats with a question unfinished for 30 s or more (or a lost one
  nobody told yet), tells lost questions' members, and starts what no run has. Without it, a chat that goes quiet
  after a crash waits for its next message.

### Run cap (continue as new)
- A run answers at most 25 questions from its chat's queue (`TELEGRAM_RUN_QUESTION_CAP`, default 25; the e2e sets 1).
  At the cap, cleanup still takes over the next queued question, then `continueInFreshRunStep` starts a fresh run for
  it with that question's hook token and the current run ends (review, 2026-12-05; 25 our choice).
- Why 25: Workflow's per-run limits are 10,000 steps and 25,000 events (review). A question takes 5 steps (claim,
  placeholder, agent, deliver, cleanup; 6 with the error line), about 3 events each plus one per retry (Workflow
  research, pricing: `step_created`, `step_started`, `step_completed`, `step_retrying`), so 25 questions are at most
  ~150 steps and well under 1,000 events: far from either limit, and a long-busy chat never grows one run's log.
- Can't double-start: the fresh run's start uses the question's own hook token, so a retried hand-off step (or any
  other start while it is live) gets `HookConflictError`, ignored; the fresh run's claim covers the rest. If the fresh
  run never starts, the question waits out the lease and is offered again (next message or the cron starts it).
- Verified in the e2e: with the cap at 1, the first run answered question 42 and handed 43 to a fresh run; both runs
  completed, and the order was placeholder 42, answer 42, placeholder 43, answer 43.

### The workflow ("answer a member message", Shape A)
- Per question: claim → placeholder → run the agent in one step with throttled progress edits from inside it →
  deliver (delete the placeholder, send the answer; buttons for proposals; edit the placeholder into the answer if it
  can't be deleted) → cleanup (user, Shape A; Workflow docs, cookbook/integrations/ai-sdk: "the entire turn retries
  together"). Then the next queued question, in the same run.
- A failure in any step before cleanup (the placeholder included: a Neon failure there) sends the error line, then
  cleanup runs. An error line that can't be sent is caught, so only cleanup can end the run early (review; catching the error line: our choice).
- The existing progress steps and agent run are reused unchanged in behaviour: `createAnswerProgress` (keyed by chat +
  message) and `createAskThresh` / `runOnboarding` (user).
- Each step builds its clients itself: the Neon client, the Telegram client and the model (`getModel("fast")`, the ops
  switch) are created inside the step; only plain JSON crosses step boundaries (user; Workflow docs,
  foundations/serialization, "step-as-factory").
- Progress edits: at most one every 1.5 s (existing `PROGRESS_EDIT_EVERY_MS`; Telegram FAQ: about 1 message per second
  per chat). The throttle state is cached in the step's memory, read from Neon once per step (our choice).
- The progress store is Neon (`telegram_answer_progress`), so the placeholder id, the last edit and the
  cleared/delivered flags survive between steps; `start` claims the row atomically, so a retried or duplicated start
  posts no second placeholder (user).

### Retries
| Step | maxRetries | Why |
|---|---|---|
| claimTurnStep | 3 | A database write; the same step id claims again on a retry. |
| startPlaceholderStep | 2 | Telegram errors are already swallowed (no placeholder is fine); a retry is for a database blip (our choice). |
| runAgentStep | 1, only if it failed within 15 s | A fast failure is likely transient and cheap to repeat. After a long run a retry would make the member wait as long again and bill the model twice, so it throws `FatalError` and the error line goes out (user: "should not retry 3x silently after a long run"; numbers our choice). The agent's own budget is 25 s (`ONBOARDING_TOTAL_TIMEOUT_MS`), well under the 300 s Hobby step limit (Workflow research, section 2). |
| deliverStep | 3 | Telegram 429 → `RetryableError` after `retry_after` (TG-API ResponseParameters); other 4xx (message not found, can't be edited, bot removed) → `FatalError` (user); 5xx and network → default retry. |
| sendFailureStep | 2 | Sends the error line once; skipped once anything of the answer reached the chat. |
| cleanupStep | 3 | Releasing the chat and handing on its queue matters; a retry hands on the same question. |
| continueInFreshRunStep | 3 | Starts the fresh run at the cap; a retry is refused by the hook token if the first try worked. |
| finishSaveStep (Save) | 0 | Drafting a vote sends a transaction and adding a rule is not idempotent; the finisher already turns every failure it sees into "failed" on the message (our choice). |
| markUnconfirmedStep (Save) | 3 | Only touches an action still "running". |

A job that does not parse is a `FatalError` in every step (user: "bad input → FatalError"). Step errors carry the
error's name only, never its message (a driver or Telegram message could echo hosts or chat text) (our choice).

### Idempotency of each step
- claim: owner = step id (above).
- start placeholder: atomic claim of the progress row (keyed by chat + message).
- deliver: every way the answer reaches the chat sets the progress row's `delivered` flag (a plain answer, the
  treasury buttons, each proposal as soon as its buttons are sent, the notes line, a refusal), so the error line never
  follows something already delivered (review).
- deliver, proposals: each proposal is stored with `request_key = "<getStepMetadata().stepId>:<n>"` (unique); a retry
  finds the row and skips any proposal whose buttons were already sent (user: "use getStepMetadata().stepId";
  Workflow docs, api-reference/workflow/get-step-metadata).
- Known gaps (our choice, accepted): a crash between sending a proposal and saving its message id, or a retry after
  the "Which treasury?" buttons or the notes line were sent, can repeat that one message; a retry after the first of
  several proposals went out sends the rest but no error line. Durability is not exactly-once (Workflow research,
  section 2: "durability is not an exactly-once guarantee").
- Memory is written after delivery and its failure is swallowed, so it never causes a resend (our choice).

### Callback queries
- Cancel, "Which treasury?" picks and "More…" stay inline: a database claim, one Telegram edit, and
  `answerCallbackQuery` right away (user: "keep inline if fast").
- Save: claimed and answered ("Saving…") inline, then the change runs in `saveActionWorkflow`, because a Squads vote
  can take a while (user: "otherwise via a workflow"); hook token `tg:save:<action id>` (our choice). If the run
  can't be started, the action is marked failed and its message says so (our choice). If the change step fails for
  good (a crash or timeout mid-way), a workflow-level catch marks the action failed and edits its message to
  "Outcome unconfirmed: Thresh lost track of this change. Check Squads before trying again." (review; wording our
  choice).
- A treasury pick continues the kept question through the same admission and queue, keyed by the tap's update id.
  The tap is already claimed, so a resend could not continue it: if taking the question fails, it is dropped and the
  member gets the error line instead of a 500 (our choice).

### State in Neon (migration 0015_telegram_durable_bot, additive)
- `telegram_questions`: the queue, the per-chat guard and update dedup (above). `job` holds the question (text, asker's
  name and username) only until it is answered, then it is cleared.
- `telegram_chat_turns`: chat memory, last 10 turns per chat within 24 hours (brief); expired turns are deleted on
  each write (user, 2026-12-05).
- `telegram_answer_progress`: progress message state, rows swept after 2 days (our choice).
- `telegram_actions.request_key`: nullable, unique (proposal idempotency).

### Where question text is kept (user, 2026-12-05: approved; also in the brief)
- Neon `telegram_chat_turns`: what the bot remembers, at most 24 hours.
- Neon `telegram_questions.job`: until the question is answered.
- Vercel Workflow: the run's input (the first question) and the cleanup step's result (each queued question it hands
  on) hold the question text and the asker's name and username, kept under Vercel Workflow's own retention: 1 day
  after the run ends on Hobby, deleted within 66 days (Vercel docs, Workflows "Retention", in the Workflow research).

### Local development
- `pnpm bot` polls with `DEV_BOT_TOKEN` only (the dev bot @thresh_test_bot), never `TELEGRAM_BOT_TOKEN`, and refuses to
  start if the dev bot has a webhook (grammY's polling would delete it) (user: separate dev token; refusal our choice).
- With `TELEGRAM_POLL_FORWARD_URL` (e.g. `http://localhost:3100/api/telegram/webhook`) and `TELEGRAM_WEBHOOK_SECRET`,
  each polled update is posted to the local webhook, so it goes through the same route and workflow as on Vercel;
  when that server doesn't answer (or answers 5xx), or without the variable, pnpm bot handles it with the same
  handlers and answer steps in-process, queue included (user: "ideally the same workflow start when a local Next
  server runs, else inline").
- Which bot speaks (answers and alerts): `TELEGRAM_BOT_TOKEN` only on Vercel's production deployment (`VERCEL_ENV=production`),
  `DEV_BOT_TOKEN` everywhere else (preview deployments, local next dev); a preview without `DEV_BOT_TOKEN` fails
  loudly (review). The watch loop's alerts follow the same rule (`readSendingBotToken`), so a preview never posts to
  real groups as the production bot, and local watch runs post as the dev bot (review, 2026-12-05).
- `pnpm telegram:webhook info|set|delete [--dev] [--drop-pending]` (user): set uses `<APP_BASE_URL>/api/telegram/webhook`,
  the secret, and `allowed_updates: ["message", "callback_query"]`; it prints which bot it acts on first.
- `pnpm e2e:telegram-webhook`: next dev + fake Telegram (`TELEGRAM_API_ROOT`) + in-process Postgres behind a
  Neon-style `/sql` endpoint (`DATABASE_HTTP_ENDPOINT`); never touches the shared database (our choice).

## Deploy checklist (order matters)
1. Apply migration 0015 (`pnpm db:migrate`) after review, **before** deploying the code that uses it: the webhook,
   the answer steps and the queue cron read and write its tables and `telegram_actions.request_key` (review).
2. Vercel env: `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `APP_BASE_URL`
   (https), `CRON_SECRET`, `WATCH_INTERVAL_MS=60000`, `OPENROUTER_API_KEY` with `AI_MODEL_AGENT` / `AI_MODEL_FAST`
   pointing at `openrouter:...` (or the ops switch), plus the existing ones (`COIN_GECKO_KEY`, `SESSION_SECRET`,
   `ADMIN_WALLETS`, Solana and proposer keys). For preview deployments, set `DEV_BOT_TOKEN` (Preview scope only) or
   expect their webhook to answer 500. Leave `TELEGRAM_POLL_FORWARD_URL`, `TELEGRAM_API_ROOT` and
   `DATABASE_HTTP_ENDPOINT` unset.
3. Deploy, then `pnpm telegram:webhook set --drop-pending` with the production env (stop the process that polls the
   production token first: a set webhook makes its getUpdates fail).
4. `pnpm telegram:webhook info`: `url` set, `pending_update_count` 0, no `last_error_message`.
5. cron-job.org jobs: the watch loop every minute and the queue backstop every 5 minutes (docs/deploy-cron.md).
6. Check a run in the Vercel dashboard (Observability > Workflows) after one question.
