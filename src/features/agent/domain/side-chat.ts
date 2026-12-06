import type { VoteDraft } from "@/features/vote-drafts/domain/vote-draft";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { MAX_CHAT_TEXT, MAX_HISTORY_TURNS, type ChatTurn } from "./chat-history";
import type { OnboardOutcome, OnboardStep } from "./onboarding";

/**
 * The side chat with Thresh on a treasury's page (AgentKitChat board): what the page tells the agent,
 * what is saved per thread and how a saved thread reads back. Pure: no DB, no framework.
 */

/** The three pages of a treasury (/t/[address], /rules, /alerts). */
export const CHAT_PAGES = ["dashboard", "rules", "alerts"] as const;
export type ChatPage = (typeof CHAT_PAGES)[number];

export const PAGE_LABELS: Record<ChatPage, string> = { dashboard: "Dashboard", rules: "Rules", alerts: "Alerts" };

/** The page of a pathname under /t/[address]; anything that is not Rules or Alerts is the Dashboard. */
export function pageOfPath(pathname: string): ChatPage {
  const segment = pathname.split("/").filter(Boolean)[2];
  return segment === "rules" || segment === "alerts" ? segment : "dashboard";
}

/** What the page tells the agent: the treasury it shows (its address and network) and which page the user is on. */
export type PageFocus = { address: string; network: SolanaNetwork; page: ChatPage };

/**
 * The user turn that opens a side chat's history: it names the treasury, so the agent's tools may read it
 * (they only accept addresses the user wrote). The address comes from the page's URL, validated by the server.
 */
export function focusTurn(focus: PageFocus): ChatTurn {
  return { role: "user", text: `I'm on the ${PAGE_LABELS[focus.page]} page of the treasury ${focus.address} (${focus.network}).` };
}

/** The icon a suggestion chip is drawn with (HFSideChat board: trend, shield, ...). */
export type PromptIcon = "trend-up" | "vault" | "alert" | "rules";

export type PagePrompt = { id: string; label: string; prompt: string; icon: PromptIcon };

/**
 * Suggestion chips above the composer, per page. Only what Thresh's tools can answer today (read the account and
 * balances, list the rules, draft a vote); the board's "what if" and "write the update" chips have no tool, so they are not here.
 */
export const PAGE_PROMPTS: Record<ChatPage, readonly PagePrompt[]> = {
  dashboard: [
    { id: "holds", label: "What does this treasury hold?", prompt: "What does this treasury hold right now?", icon: "trend-up" },
    { id: "vault", label: "Is this a Squads vault?", prompt: "Is this a Squads vault, and what is its threshold?", icon: "vault" },
    { id: "broken", label: "Which rules are broken?", prompt: "Which of our rules are broken right now?", icon: "rules" },
  ],
  rules: [
    { id: "broken", label: "Which rules are broken?", prompt: "Which of our rules are broken right now?", icon: "rules" },
    { id: "fix", label: "Draft a vote to fix one", prompt: "/vote Draft a vote to fix the broken rule", icon: "vault" },
  ],
  alerts: [
    { id: "broken", label: "Which rules are broken?", prompt: "Which of our rules are broken right now?", icon: "alert" },
    { id: "holds", label: "What does this treasury hold?", prompt: "What does this treasury hold right now?", icon: "trend-up" },
  ],
};

/** An action of the / menu: only what an existing tool really does (compile_rule, draft_vote). /explain, /update and /whatif have no tool. */
export const CHAT_ACTIONS = ["rule", "vote"] as const;
export type ChatAction = (typeof CHAT_ACTIONS)[number];

export const SLASH_ACTIONS: readonly { id: ChatAction; command: string; description: string }[] = [
  { id: "rule", command: "/rule", description: "Add a rule in your own words" },
  { id: "vote", command: "/vote", description: "Draft a Squads vote" },
];

/** The action a message asks for: its first word is /rule or /vote. The server reads it from the saved text, so a reload or Retry keeps it. */
export function actionOf(text: string): ChatAction | null {
  const word = /^\s*\/(\w+)(?=\s|$)/.exec(text)?.[1];
  return CHAT_ACTIONS.find((action) => action === word) ?? null;
}

/** The actions whose command starts with what was typed after the slash ("ru" gives /rule). */
export function matchActions(typed: string): typeof SLASH_ACTIONS {
  const query = typed.toLowerCase();
  return SLASH_ACTIONS.filter((action) => action.command.slice(1).startsWith(query));
}

/** The menu the composer shows for what is typed: "/" at the start opens the actions (and the mentions), "@" before the caret the mentions. */
export type ComposerMenu = { kind: "slash"; query: string; from: number } | { kind: "mention"; query: string; from: number };

/**
 * The menu to show for this text with the caret at `caret`; null when none applies. A "/" at the start of the text or after a
 * space opens the actions (picking one moves it to the start: see withAction), an "@" the same way opens the mentions.
 */
export function menuAt(text: string, caret: number): ComposerMenu | null {
  const before = text.slice(0, caret);
  const slash = /(?:^|\s)\/(\w*)$/.exec(before);
  if (slash) return { kind: "slash", query: slash[1], from: before.length - slash[1].length - 1 };
  const at = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (at) return { kind: "mention", query: at[1], from: before.length - at[1].length - 1 };
  return null;
}

/**
 * The text after an action is picked from the menu: the "/query" token at `from`..`caret` is taken out and the command goes
 * first (an action only counts as the message's first word), replacing any action it already began with. Returns the new
 * text and where the caret goes (the end of what was typed before, after the command).
 */
export function withAction(text: string, from: number, caret: number, command: string): { text: string; caret: number } {
  const before = text.slice(0, from);
  const rest = (before + text.slice(caret)).replace(/^\s*\/\w+(?=\s|$)/, "").trimStart();
  const next = `${command} ${rest}`;
  return { text: next, caret: `${command} ${before.replace(/^\s*\/\w+(?=\s|$)/, "").trimStart()}`.length };
}

/** The mentions a typed query narrows down to (its words anywhere in the label or token). */
export function filterMentions(options: readonly Mention[], query: string): Mention[] {
  const needle = query.toLowerCase();
  return options.filter((m) => m.label.toLowerCase().includes(needle) || m.token.toLowerCase().includes(needle));
}

/** Something a message can mention: a coin the treasury holds, one of its rules, or an address it paid or was paid by. */
export const MENTION_KINDS = ["coin", "rule", "address"] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];
export type Mention = {
  kind: MentionKind;
  /** What the menu shows: "SOL", "no coin above 40%", the shortened address. */
  label: string;
  /** What goes into the message: "@SOL", '@rule "no coin above 40%"', "@" and the full address. */
  token: string;
  /** The coin's symbol, the rule's id, the address: what the server hands the agent. */
  ref: string;
};

export const MAX_MENTIONS = 5;

/** The mentions of a message: the picked ones whose token is still in its text. */
export function mentionsIn(text: string, picked: readonly Mention[]): Mention[] {
  const seen = new Set<string>();
  return picked.filter((m) => text.includes(m.token) && !seen.has(m.token) && seen.add(m.token)).slice(0, MAX_MENTIONS);
}

/**
 * The user turn that tells the agent what a message mentions, in plain words (the focus turn's sibling: it comes from
 * what the user picked in the menu, and the agent reads it as the user's own words). Null when nothing is mentioned.
 */
export function mentionsTurn(mentions: readonly { kind: MentionKind; label: string; ref: string }[]): ChatTurn | null {
  if (mentions.length === 0) return null;
  const parts = mentions.map((m) => {
    if (m.kind === "coin") return `the coin ${m.ref}`;
    if (m.kind === "rule") return `the rule "${m.label}" (rule id ${m.ref})`;
    return `the address ${m.ref}`;
  });
  return { role: "user", text: `My next message mentions ${parts.join(", ")}.` };
}

/** What each / action asks of the agent, as a fixed line for its instructions (never the user's words). */
export const ACTION_LINES: Record<ChatAction, string> = {
  rule: "The user chose the /rule action: turn what they describe into a rule with compile_rule (one call per rule). Say what you will check from the tool's answer. Do not say the rule is saved: the page shows it with an Add rule button the user presses.",
  vote: "The user chose the /vote action: call list_rules, then draft_vote once for the rule they mean (it must be broken). If it is not clear which rule, ask instead of drafting.",
};

/** Real numbers about what the page shows; each is null when it could not be read (then it is left out of the line). */
export type ChatContext = {
  totalValueUsd: number | null;
  brokenRules: number | null;
  newAlerts: number | null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const usd = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;

/**
 * "I see what you see: $55,000, 3 broken rules, 3 new alerts." Only the pieces the page shows and that were read;
 * null when there are none. Dashboard: value, broken rules, new alerts; Rules: broken rules; Alerts: new alerts.
 */
export function contextLine(page: ChatPage, context: ChatContext): string | null {
  const pieces: (string | null)[] = [];
  if (page === "dashboard" && context.totalValueUsd !== null) pieces.push(usd(context.totalValueUsd));
  if ((page === "dashboard" || page === "rules") && context.brokenRules !== null) pieces.push(plural(context.brokenRules, "broken rule", "broken rules"));
  if ((page === "dashboard" || page === "alerts") && context.newAlerts !== null) pieces.push(plural(context.newAlerts, "new alert", "new alerts"));
  const shown = pieces.filter((piece): piece is string => piece !== null);
  return shown.length > 0 ? `I see what you see: ${shown.join(", ")}.` : null;
}

/** The side chat's thread list entry: its title (the first question, cut) and when it was last used. */
export type ThreadSummary = { id: string; title: string; updatedAt: number };

export const THREAD_TITLE_MAX = 40;
export const NEW_CHAT_TITLE = "New chat";

/** When a thread was last used, for the list: "Today 12:04", else "4 Dec". */
export function threadDate(updatedAt: number, nowMs: number): string {
  const date = new Date(updatedAt);
  const now = new Date(nowMs);
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return `Today ${date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** The line above a reopened conversation (HFSideChat): "Earlier today · 12:04", or the date for an older one. */
export function earlierLabel(askedAt: number, nowMs: number): string {
  const date = new Date(askedAt);
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const when = threadDate(askedAt, nowMs);
  return when.startsWith("Today") ? `Earlier today · ${time}` : `${when} · ${time}`;
}

/** A thread's title: its first user message on one line, cut to about 40 characters; "New chat" before it has one. */
export function threadTitle(firstQuestion: string | null | undefined): string {
  const line = (firstQuestion ?? "").replace(/\s+/g, " ").trim();
  if (line === "") return NEW_CHAT_TITLE;
  return line.length > THREAD_TITLE_MAX ? `${line.slice(0, THREAD_TITLE_MAX - 1).trimEnd()}…` : line;
}

/** The lists the @ menu picks from: the same data the agent's tools read (holdings, list_rules, the 30-day transfers). */
export type MentionOptions = { coins: Mention[]; rules: Mention[]; addresses: Mention[] };

const MAX_COIN_OPTIONS = 8;
const MAX_RULE_OPTIONS = 8;
const MAX_ADDRESS_OPTIONS = 5;

const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** The coins held, largest first (one entry per symbol). A symbol the server would not hand the agent is left out. */
export function coinOptions(holdings: readonly { symbol: string | null; valueUsd: number | null }[]): Mention[] {
  const bySymbol = new Map<string, number>();
  for (const { symbol, valueUsd } of holdings) {
    if (!symbol || !COIN_SYMBOL.test(symbol)) continue;
    bySymbol.set(symbol, (bySymbol.get(symbol) ?? 0) + (valueUsd ?? 0));
  }
  return [...bySymbol.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_COIN_OPTIONS)
    .map(([symbol]) => ({ kind: "coin", label: symbol, token: `@${symbol}`, ref: symbol }));
}

/** The treasury's rules as mentions: the rule's words in the token, its id as the reference. */
export function ruleOptions(rules: readonly { id: string; text: string }[]): Mention[] {
  return rules
    .filter((rule) => RULE_ID.test(rule.id))
    .slice(0, MAX_RULE_OPTIONS)
    .map((rule) => {
      const words = oneLine(rule.text, MAX_MENTION_LABEL).replace(/"/g, "'");
      return { kind: "rule", label: words, token: `@rule "${words}"`, ref: rule.id };
    });
}

/**
 * The addresses the treasury paid or was paid by in the transfers it reads, newest first, once each, never its own.
 * An empty list when the transfers could not be read (devnet has none): the menu then has no address section.
 */
export function addressOptions(transfers: readonly { direction: "in" | "out"; fromAddress: string; toAddress: string; blockTimestamp: string }[], own: string): Mention[] {
  const seen = new Set<string>();
  const options: Mention[] = [];
  for (const t of [...transfers].sort((a, b) => Date.parse(b.blockTimestamp) - Date.parse(a.blockTimestamp))) {
    const other = t.direction === "out" ? t.toAddress : t.fromAddress;
    if (other === own || seen.has(other) || !isSolanaAddress(other)) continue;
    seen.add(other);
    options.push({ kind: "address", label: shortAddress(other), token: `@${other}`, ref: other });
    if (options.length === MAX_ADDRESS_OPTIONS) break;
  }
  return options;
}

const COIN_SYMBOL = /^[A-Za-z0-9]{1,12}$/;
const RULE_ID = /^[\w-]{1,64}$/;
const MAX_MENTION_LABEL = 120;
const oneLine = (text: string, max: number) => text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The mentions a request carries, checked: a coin is a plain symbol, a rule has a plain id and one line of words, an
 * address is a Solana address. What does not hold is dropped, and no more than MAX_MENTIONS stay. Only these reach the agent.
 */
export function cleanMentions(raw: readonly { kind: MentionKind; label: string; ref: string }[]): { kind: MentionKind; label: string; ref: string }[] {
  const clean: { kind: MentionKind; label: string; ref: string }[] = [];
  for (const m of raw) {
    if (m.kind === "coin" && COIN_SYMBOL.test(m.ref)) clean.push({ kind: m.kind, label: m.ref, ref: m.ref });
    else if (m.kind === "rule" && RULE_ID.test(m.ref)) clean.push({ kind: m.kind, label: oneLine(m.label, MAX_MENTION_LABEL).replace(/"/g, "'"), ref: m.ref });
    else if (m.kind === "address" && isSolanaAddress(m.ref)) clean.push({ kind: m.kind, label: shortAddress(m.ref), ref: m.ref });
  }
  return clean.slice(0, MAX_MENTIONS);
}

/** What an answer's source chips say, by the tool that read it: only tools that use CoinGecko have one. */
const SOURCE_LABELS: Partial<Record<OnboardStep["tool"], string>> = { get_holdings: "CoinGecko · wallet balances" };

/** The chips under an answer: one per CoinGecko-backed tool that ran and finished (a tool that did not use CoinGecko has none). */
export function sourcesOf(steps: readonly OnboardStep[]): string[] {
  const labels = steps.flatMap((step) => (step.dataSource === "coingecko" && step.status === "done" ? (SOURCE_LABELS[step.tool] ?? []) : []));
  return [...new Set(labels)];
}

export type TextSegment = { kind: "text" | "action" | "mention"; text: string };

const MENTION_TOKEN = /(?<=^|\s)(?:@rule "[^"\n]*"|@[1-9A-HJ-NP-Za-km-z]{32,44}|@[A-Za-z0-9]{1,12})/g;

/** A user message split for drawing: its leading /action, its @mentions and the words between. */
export function userSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let rest = text;
  const action = actionOf(text);
  if (action) {
    const lead = /^\s*(\/\w+)/.exec(text)![0];
    segments.push({ kind: "action", text: lead.trim() });
    rest = text.slice(lead.length);
  }
  let from = 0;
  for (const match of rest.matchAll(MENTION_TOKEN)) {
    if (match.index > from) segments.push({ kind: "text", text: rest.slice(from, match.index) });
    segments.push({ kind: "mention", text: match[0] });
    from = match.index + match[0].length;
  }
  if (from < rest.length) segments.push({ kind: "text", text: rest.slice(from) });
  return segments;
}

const NUMBER = /\$?\d(?:[\d,]*\d)?(?:\.\d+)?%?(?: [A-Z]{2,6}\b)?/g;

/** An answer split so its numbers can be bold ("$9,075", "46%", "4,000 USDC"); words without a number stay plain. */
export function emphasizeNumbers(text: string): { text: string; bold: boolean }[] {
  const parts: { text: string; bold: boolean }[] = [];
  let from = 0;
  for (const match of text.matchAll(NUMBER)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), bold: false });
    parts.push({ text: match[0], bold: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), bold: false });
  return parts;
}

/** The panel's line while nobody is logged in: the chat is saved for this browser (a guest), and moves to the wallet at login. */
export const SIDE_CHAT_LOGIN_LINE = "Log in to keep your chats on every device";

/** The panel's line when a logged-in turn could not be saved: Thresh still answers. */
export const SAVE_FAILED_LINE = "Couldn't save this chat. Thresh still answers, but this turn won't be kept.";

/** A reloaded turn that never got its answer (the page was closed or reloaded mid-turn). */
export const INTERRUPTED_LINE = "Thresh didn't finish answering this one.";

export const MESSAGE_ROLES = ["user", "thresh"] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];
export const MESSAGE_STATUSES = ["done", "failed"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** A Squads vote drafted (or found open) in a turn, shown as a proposal card. */
export type ChatVoteCard = { status: "drafted" | "already_open"; draft: VoteDraft };

/** One saved message. A user message is saved when the turn starts, Thresh's answer when it ends. */
export type SavedMessage = {
  id: string;
  role: MessageRole;
  /** For Thresh's message: the id of the user message it answers; null for a user message. */
  replyTo: string | null;
  /** For a regenerate's new user message: the question whose answer it replaces (hidden from reads while the link exists); else null. */
  replacesQuestionId: string | null;
  /** The user's words; for Thresh the answer as shown (empty when the turn failed). */
  text: string;
  /** Thresh's tool rows (empty for a user message). */
  steps: OnboardStep[];
  outcome: OnboardOutcome | null;
  votes: ChatVoteCard[];
  /** How long Thresh worked (`Worked for Xs`); null for a user message. */
  durationMs: number | null;
  status: MessageStatus;
  createdAt: Date;
};

/** A saved thread. `wallet` is null for a guest's thread; the guest's id (a bearer secret) is never part of it. */
export type SavedThread = { id: string; wallet: string | null; address: string; network: SolanaNetwork; createdAt: Date; updatedAt: Date };

/** One exchange as the panel shows it: plain data, safe to send to the browser. */
export type SavedTurn = {
  id: string;
  text: string;
  /** What Thresh said (empty for a turn that threw; the error line for an undecided or offline one). */
  answer: string;
  /** done: answered; failed: Thresh hit an error or could not decide (Retry); interrupted: the message has no answer at all. */
  state: "done" | "failed" | "interrupted";
  steps: OnboardStep[];
  outcome: OnboardOutcome | null;
  votes: ChatVoteCard[];
  durationMs: number | null;
  /** When the user sent it and when Thresh finished (epoch ms; null while interrupted). */
  askedAt: number;
  answeredAt: number | null;
  /** The question whose answer this turn regenerates, while that link exists (a Retry of this turn carries it on); else null. */
  replaces: string | null;
};

/**
 * Reads a saved thread (oldest first) as exchanges, one per user message in the order they were asked. Thresh's
 * answer is the message whose replyTo is that user message, wherever it sits, so turns that ran at once cannot
 * swap answers. A user message no answer replies to never got one and reads as interrupted. A Thresh message
 * that replies to nothing in the thread is ignored. A question that a regenerate replaces is left out (the screen shows
 * the new one only), until the replacement's answer is saved and the old one is deleted.
 */
export function readTurns(messages: readonly SavedMessage[]): SavedTurn[] {
  const answers = new Map<string, SavedMessage>();
  for (const message of messages) {
    if (message.role === "thresh" && message.replyTo) answers.set(message.replyTo, message);
  }
  const replaced = new Set(messages.flatMap((m) => (m.role === "user" && m.replacesQuestionId ? [m.replacesQuestionId] : [])));
  return messages.flatMap((user): SavedTurn[] => {
    if (user.role !== "user" || replaced.has(user.id)) return [];
    const answer = answers.get(user.id);
    if (!answer) {
      return [{ id: user.id, text: user.text, answer: "", state: "interrupted", steps: [], outcome: null, votes: [], durationMs: null, askedAt: user.createdAt.getTime(), answeredAt: null, replaces: user.replacesQuestionId }];
    }
    return [
      {
        id: user.id,
        text: user.text,
        answer: answer.text,
        state: answer.status,
        steps: answer.steps,
        outcome: answer.outcome,
        votes: answer.votes,
        durationMs: answer.durationMs,
        askedAt: user.createdAt.getTime(),
        answeredAt: answer.createdAt.getTime(),
        replaces: user.replacesQuestionId,
      },
    ];
  });
}

/**
 * The turn a Retry replaces: the newest one, when it asked this same text and did not end in a good answer
 * (failed, or never answered). A done turn is never replaced.
 */
export function retriedTurn(turns: readonly SavedTurn[], text: string): SavedTurn | null {
  const last = turns.at(-1);
  return last && last.text === text && last.state !== "done" ? last : null;
}

/**
 * The conversation as the model sees it, from the saved thread: every question, and the answer of each
 * turn that was answered (a failed or interrupted turn has none). The newest MAX_HISTORY_TURNS messages.
 */
export function historyOf(turns: readonly SavedTurn[]): ChatTurn[] {
  const history = turns.flatMap((turn): ChatTurn[] => {
    const user: ChatTurn = { role: "user", text: turn.text };
    return turn.state === "done" && turn.answer ? [user, { role: "assistant", text: turn.answer }] : [user];
  });
  return history.slice(-MAX_HISTORY_TURNS).map((turn) => ({ ...turn, text: turn.text.slice(0, MAX_CHAT_TEXT) }));
}

/** The words Thresh said for an outcome: the checks' summary, the undecided line, or the plain reply. */
export function answerText(outcome: OnboardOutcome): string {
  return outcome.result?.summary ?? outcome.undecidedLine ?? outcome.reply ?? "";
}
