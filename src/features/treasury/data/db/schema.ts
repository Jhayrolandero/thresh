import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";

import { MODEL_ROLES } from "@/features/agent/domain/model-role";
import { MESSAGE_ROLES, MESSAGE_STATUSES } from "@/features/agent/domain/side-chat";
import { OWNER_KINDS } from "@/features/auth/domain/owner";
import { ACTIVITY_ACTIONS } from "@/features/ops/domain/activity";
import { RULE_AUTHORS } from "@/features/rules/domain/rule";
import type { AnswerJob } from "@/features/telegram/domain/answer-job";
import { CLEARED_OUTCOMES } from "@/features/telegram/domain/answer-progress-state";
import { ACTION_STATUSES } from "@/features/telegram/domain/pending-action";
import { CHOICE_KINDS, CHOICE_STATUSES } from "@/features/telegram/domain/treasury-choice";
import type { PreparedCreate, SuggestionDetails } from "@/features/vote-drafts/domain/vote-suggestion";
import { ALERT_KINDS, TELEGRAM_STATUSES } from "@/features/watch/domain/alert";

import { SOLANA_NETWORKS } from "../../domain/solana-account";
import { WATCHABLE_KINDS } from "../../domain/watched-treasury";

export const networkEnum = pgEnum("network", SOLANA_NETWORKS);

export const treasuries = pgTable(
  "treasuries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    address: text("address").notNull(),
    network: networkEnum("network").notNull(),
    kind: text("kind", { enum: WATCHABLE_KINDS }).notNull(),
    multisigAddress: text("multisig_address"),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("treasuries_address_network_unique").on(t.address, t.network)],
);

/**
 * Who watches a treasury: a wallet, or a guest (a random id in a signed cookie). The treasury row stays shared (rules, alerts,
 * votes and the Telegram link stay on it); this table only says whose sidebar lists it. Goes with its treasury.
 */
export const treasuryWatchers = pgTable(
  "treasury_watchers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    ownerKind: text("owner_kind", { enum: OWNER_KINDS }).notNull(),
    ownerId: text("owner_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("treasury_watchers_owner_unique").on(t.treasuryId, t.ownerKind, t.ownerId), index("treasury_watchers_owner_idx").on(t.ownerKind, t.ownerId)],
);

/** A rule in the member's own words and the check it was compiled into (versioned JSON, see rules/domain/check.ts). */
export const rules = pgTable(
  "rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    check: jsonb("check").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    addedBy: text("added_by", { enum: RULE_AUTHORS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * When the rule was last armed: saved, or turned on. A price-level rule fires once; it counts as fired when a
     * rule_broken alert for it was made at or after this time, and is then switched off. Turning it on sets this again.
     */
    armedAt: timestamp("armed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rules_treasury_id_idx").on(t.treasuryId)],
);

/** The Telegram group a treasury is linked to: one group per treasury (brief, to confirm). Goes with its treasury. */
export const telegramLinks = pgTable(
  "telegram_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    /** Telegram chat ids are 64-bit; supergroups are far past 32 bits (and negative). */
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    chatTitle: text("chat_title").notNull(),
    linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("telegram_links_treasury_id_unique").on(t.treasuryId), index("telegram_links_chat_id_idx").on(t.chatId)],
);

/** A one-time code that links a Telegram group to a treasury; valid until expires_at, once. */
export const linkCodes = pgTable(
  "link_codes",
  {
    code: text("code").primaryKey(),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** The wallet that asked for the code on the web; null for a code made by a script. Carried to the group's link in the activity log. */
    issuedByWallet: text("issued_by_wallet"),
  },
  (t) => [index("link_codes_treasury_id_idx").on(t.treasuryId)],
);

/**
 * A change Thresh proposed in a linked group, waiting for an admin's Save (telegram feature).
 * The first tap claims it with one UPDATE (status pending to running or cancelled, before expires_at),
 * so a double tap or two admins cannot run it twice. The change itself is the `action` JSON
 * (see agent/domain/proposed-action.ts), checked again when it is run.
 */
export const telegramActions = pgTable(
  "telegram_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    /** Telegram user id of the admin who asked. */
    requestedBy: bigint("requested_by", { mode: "number" }).notNull(),
    action: jsonb("action").notNull(),
    status: text("status", { enum: ACTION_STATUSES }).notNull().default("pending"),
    /** The bot message carrying the buttons, once sent. */
    messageId: bigint("message_id", { mode: "number" }),
    /** Telegram user id of the admin who tapped. */
    resolvedBy: bigint("resolved_by", { mode: "number" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    /**
     * Set when a workflow step proposed it ("<step id>:<n>"): a retried step finds the row it made and does not
     * send the buttons twice. Null for proposals from the polling bot.
     */
    requestKey: text("request_key"),
  },
  (t) => [index("telegram_actions_treasury_id_idx").on(t.treasuryId), unique("telegram_actions_request_key_unique").on(t.requestKey)],
);

/**
 * One member question the bot took on, and the chat's queue (telegram feature), shared by every instance and
 * workflow step:
 * - question_key ("<chat id>:<update id>") is unique, so Telegram sending the same update twice is taken once;
 * - running_since is set when it is the question's turn; at most one running unfinished row per chat (partial
 *   unique index), so a chat is answered one question at a time; the others wait, in seq (arrival) order;
 * - dispatched_at: a workflow run was started for it (or the running one took it over: handed_from is that
 *   question's key); owner: the step that claimed it, so two runs never answer the same question;
 * - job: the question as the run needs it (its text and the asker's name), cleared when it finishes;
 * - lost_at: its run died while answering and the lease passed; job is kept until the member is told (once);
 * - rows received in the last hour count toward the chat's 20 an hour (brief).
 * Admission is one INSERT (the Neon HTTP driver has no transactions); see data/chat-question-repository.
 */
export const telegramQuestions = pgTable(
  "telegram_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    questionKey: text("question_key").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    runningSince: timestamp("running_since", { withTimezone: true }),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    handedFrom: text("handed_from"),
    owner: text("owner"),
    job: jsonb("job").$type<AnswerJob>(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    lostAt: timestamp("lost_at", { withTimezone: true }),
  },
  (t) => [
    unique("telegram_questions_question_key_unique").on(t.questionKey),
    uniqueIndex("telegram_questions_one_running_idx").on(t.chatId).where(sql`${t.runningSince} is not null and ${t.finishedAt} is null`),
    index("telegram_questions_chat_received_idx").on(t.chatId, t.receivedAt),
    index("telegram_questions_chat_seq_idx").on(t.chatId, t.seq),
  ],
);

/**
 * What Thresh remembers of its conversation in a group (telegram feature): members' questions to it and what
 * the group was shown, the last 10 within 24 hours (brief, "Memory of the chat"). The id orders the turns.
 */
export const telegramChatTurns = pgTable(
  "telegram_chat_turns",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    text: text("text").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (t) => [index("telegram_chat_turns_chat_id_idx").on(t.chatId, t.id), index("telegram_chat_turns_at_idx").on(t.at)],
);

/**
 * The "Thresh is on it…" message of one question (telegram feature), so each workflow step finds what the
 * steps before it did: the placeholder's id, the last progress text and when it was edited, and whether the
 * placeholder was cleared and the answer delivered. Keyed by the member's message (chat id + message id).
 */
export const telegramAnswerProgress = pgTable(
  "telegram_answer_progress",
  {
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    messageId: bigint("message_id", { mode: "number" }).notNull(),
    placeholderId: bigint("placeholder_id", { mode: "number" }),
    lastText: text("last_text").notNull(),
    lastEditAt: timestamp("last_edit_at", { withTimezone: true }).notNull(),
    cleared: text("cleared", { enum: CLEARED_OUTCOMES }),
    delivered: boolean("delivered").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.messageId] }), index("telegram_answer_progress_created_at_idx").on(t.createdAt)],
);

/**
 * A "Which treasury?" question waiting for a tap (telegram feature): the member's request, kept so the tap
 * continues it exactly (Telegram nests only one reply level, so it can't be read back from the message).
 * The first treasury tap claims it with one UPDATE (status pending to picked, before expires_at), so two
 * fast taps give one answer. `treasury_ids` is the likely treasuries, most likely first: a button carries
 * its position in it, and "More…" pages through it. Not tied to a treasury row: the ids are checked
 * against the group's links when a button is tapped.
 *
 * The same row also keeps a "Which rule?" question (kind vote_rule or change_rule): `treasury_ids` then holds
 * the one treasury, and `rule_choice` the candidate rules (ids and words) and what was asked for.
 */
export const telegramChoices = pgTable("telegram_choices", {
  id: uuid("id").primaryKey().defaultRandom(),
  chatId: bigint("chat_id", { mode: "number" }).notNull(),
  /** Telegram user id of the member who asked; null when Telegram gave no sender (an anonymous admin). */
  askedBy: bigint("asked_by", { mode: "number" }),
  /** The member's message, so the continued request can be answered in its thread. */
  messageId: bigint("message_id", { mode: "number" }).notNull(),
  /** The question without the @mention. */
  text: text("text").notNull(),
  /** When it replied to one of the bot's messages: that message's text and id. */
  replyToText: text("reply_to_text"),
  replyToMessageId: bigint("reply_to_message_id", { mode: "number" }),
  treasuryIds: jsonb("treasury_ids").notNull(),
  kind: text("kind", { enum: CHOICE_KINDS }).notNull().default("treasury"),
  /** Only for a rule question: { network, change, rules: [{ id, text }] } (change: null for a vote). */
  ruleChoice: jsonb("rule_choice"),
  /**
   * The delivery step that made this question (a workflow step id, stable across its retries): a retried
   * step finds its row again instead of making a second, independently usable one. Null for a question made
   * outside a workflow (the polling bot).
   */
  requestKey: text("request_key"),
  /** The bot message the buttons are on; null until it is sent. A retry that finds it set does not send again. */
  pickerMessageId: bigint("picker_message_id", { mode: "number" }),
  status: text("status", { enum: CHOICE_STATUSES }).notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
},
(t) => [uniqueIndex("telegram_choices_request_key_idx").on(t.requestKey).where(sql`${t.requestKey} is not null`)]);

/**
 * A one-use sign-in nonce (auth feature). The wallet signs the message built from it, its issued-at
 * time and the domain it was issued for; verifying claims it with one UPDATE (used_at), before expires_at.
 */
export const loginNonces = pgTable(
  "login_nonces",
  {
    nonce: text("nonce").primaryKey(),
    domain: text("domain").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [index("login_nonces_expires_at_idx").on(t.expiresAt)],
);

export const SQUAD_DRAFT_STATUSES = ["pending", "submitted", "failed", "suggested", "closed"] as const;

/**
 * A Squads vote Thresh drafted (vote-drafts feature). The proposal
 * itself lives on chain; this row ties it to the rule and treasury it was
 * drafted for, so a second draft is not made while one is still open.
 * A suggestion (status suggested) is a vote Thresh could not create itself: nothing is on chain, so it has no
 * transaction index or proposal until a member creates it (then it goes pending, then submitted, like a draft).
 */
export const squadDrafts = pgTable(
  "squad_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null when the draft was not made for a rule, or the rule was deleted since. */
    ruleId: uuid("rule_id").references(() => rules.id, { onDelete: "set null" }),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    multisig: text("multisig").notNull(),
    /** Null for a suggestion that no member has created yet (nothing on chain). */
    transactionIndex: bigint("transaction_index", { mode: "number" }),
    proposalPda: text("proposal_pda"),
    /** Null until the transaction is sent (and when a landed draft was found on chain without it). */
    signature: text("signature"),
    /**
     * pending: reserved before sending (the expected index and proposal are known), outcome not yet
     * confirmed; submitted: the proposal is on chain; failed: it never landed. Rows from before this
     * column existed were all submitted. suggested: Thresh couldn't create it, a member may; closed: its rule
     * read not broken any more before anyone created it.
     */
    status: text("status", { enum: SQUAD_DRAFT_STATUSES }).notNull().default("submitted"),
    /** What a suggestion would swap (kept once a member creates it); null for Thresh's own drafts. */
    suggestion: jsonb("suggestion").$type<SuggestionDetails>(),
    /** The member wallet that created the proposal from a suggestion; null when Thresh created it. */
    createdBy: text("created_by"),
    /** The create transaction last built for a member, until it is signed or expires; null otherwise. */
    prepared: jsonb("prepared").$type<PreparedCreate>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("squad_drafts_treasury_rule_idx").on(t.treasuryId, t.ruleId),
    // One draft in flight per rule: a second request cannot reserve while one is pending.
    uniqueIndex("squad_drafts_one_pending_per_rule").on(t.treasuryId, t.ruleId).where(sql`${t.status} = 'pending'`),
    // One open suggestion per rule.
    uniqueIndex("squad_drafts_one_suggestion_per_rule").on(t.treasuryId, t.ruleId).where(sql`${t.status} = 'suggested'`),
  ],
);

/**
 * What Thresh noticed (watch feature): one row per event. dedupe_key is unique, so a tick that
 * runs again cannot make the same alert twice. squad_draft_id is the vote drafted for a broken rule.
 */
export const alerts = pgTable(
  "alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    treasuryId: uuid("treasury_id")
      .notNull()
      .references(() => treasuries.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ALERT_KINDS }).notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    title: text("title").notNull(),
    /** The explanation: one or two sentences, from the facts. */
    body: text("body").notNull(),
    facts: jsonb("facts").notNull(),
    /** "CoinGecko · wallet transfers": where the facts came from. */
    source: text("source").notNull(),
    squadDraftId: uuid("squad_draft_id").references(() => squadDrafts.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    telegramMessageId: bigint("telegram_message_id", { mode: "number" }),
    /** The chat the alert was posted to: message ids are per chat, so a reply is matched on both. Null for alerts posted before this was kept. */
    telegramChatId: bigint("telegram_chat_id", { mode: "number" }),
    /** Where the alert is on its way to Telegram; the failed tries are counted in the value (see watch/domain/alert.ts). */
    telegramStatus: text("telegram_status", { enum: TELEGRAM_STATUSES }).notNull().default("pending"),
  },
  (t) => [
    unique("alerts_dedupe_key_unique").on(t.dedupeKey),
    index("alerts_treasury_created_idx").on(t.treasuryId, t.createdAt),
    index("alerts_telegram_post_idx").on(t.telegramChatId, t.telegramMessageId),
  ],
);

/** What the watch loop saw last time, per treasury: the baseline the next tick compares with. */
export const watchState = pgTable("watch_state", {
  treasuryId: uuid("treasury_id")
    .primaryKey()
    .references(() => treasuries.id, { onDelete: "cascade" }),
  /** Key of the newest payment out seen; null until the first payment read (a baseline). */
  lastPaymentCursor: text("last_payment_cursor"),
  lastPaymentTime: timestamp("last_payment_time", { withTimezone: true }),
  /** Rule id to the status the last tick saw (broken, close, ok or unknown). */
  lastRuleStatuses: jsonb("last_rule_statuses").notNull().default(sql`'{}'::jsonb`),
  /** When the last tick that read this treasury finished well. */
  lastTickAt: timestamp("last_tick_at", { withTimezone: true }),
  /** What went wrong in the last tick, in words with no secrets; null when it went well. */
  lastError: text("last_error"),
  /** The tick working on this treasury holds this lease until lease_until, so two ticks (pnpm watch and the cron route) never run it at once. */
  leaseOwner: text("lease_owner"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
});


/** Every wallet that has logged in (ops feature): first and last time seen and how many logins. */
export const appUsers = pgTable("app_users", {
  wallet: text("wallet").primaryKey(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  loginCount: integer("login_count").notNull().default(1),
});

/**
 * What people did in Thresh, one row per action (ops feature). A web action carries the session
 * wallet; a Telegram Save tap carries the Telegram user id (and the wallet that issued the group's link
 * code, for a link). No history before this table was added. A treasury that is removed leaves its events.
 */
export const activityEvents = pgTable(
  "activity_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    wallet: text("wallet"),
    telegramUserId: bigint("telegram_user_id", { mode: "number" }),
    action: text("action", { enum: ACTIVITY_ACTIONS }).notNull(),
    treasuryId: uuid("treasury_id").references(() => treasuries.id, { onDelete: "set null" }),
    /** What the action was about in words (a rule's text, a new name); never a secret. */
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_events_created_at_idx").on(t.createdAt), index("activity_events_wallet_idx").on(t.wallet)],
);

/**
 * A side-chat thread: one conversation of a wallet (or a guest) about a treasury (address and network). A wallet has many per
 * treasury; the client makes the id, so the first message and the + button create a thread with one insert that
 * does nothing on a conflict (two sends at once end up in one thread). The title is the first user message.
 */
export const chatThreads = pgTable(
  "chat_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The logged-in wallet that owns the thread; null for a guest's thread (then guest_id is set). */
    wallet: text("wallet"),
    /**
     * The guest that started the thread (the id in their signed cookie); a secret: never returned to the page. Null for a wallet's thread.
     * Login sets the wallet and keeps this id: the guest's turn that is still being answered then finishes into the thread (see ChatRepository.addAnswer).
     * A thread with a wallet belongs to the wallet, whatever this says.
     */
    guestId: text("guest_id"),
    address: text("address").notNull(),
    network: networkEnum("network").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("chat_threads_wallet_treasury_idx").on(t.wallet, t.address, t.network, t.updatedAt),
    index("chat_threads_guest_treasury_idx").on(t.guestId, t.address, t.network, t.updatedAt),
    // Someone owns it: a wallet, or (until login) a guest.
    check("chat_threads_has_owner", sql`${t.wallet} is not null or ${t.guestId} is not null`),
  ],
);

/**
 * One message of a thread: the user's, saved when the turn starts, or Thresh's, saved when it ends (its tool
 * rows, outcome and drafted votes as JSON). A Thresh message names its question in reply_to, so turns that run at
 * once cannot swap answers; a user message no Thresh message replies to reads as interrupted.
 */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => chatThreads.id, { onDelete: "cascade" }),
    role: text("role", { enum: MESSAGE_ROLES }).notNull(),
    /** For Thresh's message: the user message it answers (deleting the question deletes its answer). Null for a user message. */
    replyTo: uuid("reply_to").references((): AnyPgColumn => chatMessages.id, { onDelete: "cascade" }),
    /**
     * For a regenerate's new user message: the question whose answer it replaces. That exchange is left out of the model's
     * history and of what a reload shows, and is deleted once this question has a done answer (then this becomes null).
     * A Retry of the new question carries the link on. Null for every other message.
     */
    replacesQuestionId: uuid("replaces_question_id").references((): AnyPgColumn => chatMessages.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    steps: jsonb("steps").notNull().default(sql`'[]'::jsonb`),
    outcome: jsonb("outcome"),
    votes: jsonb("votes").notNull().default(sql`'[]'::jsonb`),
    durationMs: integer("duration_ms"),
    status: text("status", { enum: MESSAGE_STATUSES }).notNull().default("done"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("chat_messages_thread_created_idx").on(t.threadId, t.createdAt),
    // A question has at most one answer.
    unique("chat_messages_reply_to_unique").on(t.replyTo),
  ],
);

/**
 * The ops switch for which provider:model each AI role uses (agent feature). One row per role, made on the first save
 * or the first recorded failure. provider and model are both null when no override is set (the role then follows .env
 * or the default): "Reset to .env" nulls them and keeps the row, so the last error stays. last_error is a short
 * sanitized note (status code and vendor message, never a key or a prompt), cleared on the next success or save.
 */
export const aiModelSettings = pgTable("ai_model_settings", {
  role: text("role", { enum: MODEL_ROLES }).primaryKey(),
  provider: text("provider"),
  model: text("model"),
  /** The admin wallet that last saved or reset it; null on a row made only by a recorded failure. */
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  lastError: text("last_error"),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
});
