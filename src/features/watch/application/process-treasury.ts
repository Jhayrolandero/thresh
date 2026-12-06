import type { PaymentOut } from "@/features/treasury/domain/payments";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";
import { treasuryLabel } from "@/features/treasury/domain/treasury-label";
import { treasuryHeading } from "@/features/telegram/domain/copy";
import { voteButtons } from "@/features/telegram/domain/vote-buttons";
import { MAINNET_VOTE_WARNING } from "@/features/vote-drafts/domain/vote-draft";

import type { AlertStore, AlertToStore, StoredAlert } from "../data/alert-repository";
import type { TelegramPoster } from "../data/telegram-poster";
import type { WatchStateStore } from "../data/watch-state-repository";
import {
  NEW_WINDOW_MS,
  afterFailedPost,
  isPostedToTelegram,
  type AlertDraft,
  type AlertFacts,
  type RuleFacts,
  type Headline,
  type TelegramStatus,
  type VoteFact,
} from "../domain/alert";
import { detectPaymentsOut } from "../domain/detect-payments";
import { detectPriceMoves, type HeldCoin } from "../domain/detect-price-moves";
import { detectRuleChanges, ruleAlertDraft, type RuleReading } from "../domain/detect-rule-changes";
import { SOURCE_PRICE_NEWS } from "../domain/alert";
import { withTurnedOffNote } from "../domain/explain";
import { alertsTabUrl, telegramText } from "../domain/telegram-message";

/** Everything one tick reads about a treasury, in the shapes the detectors take. */
export type TreasuryWorld = {
  /** Every enabled rule, checked now. */
  rules: RuleReading[];
  /** Payments out in the 30-day window, newest first; null when they could not be read (or devnet has none). */
  payments: PaymentOut[] | null;
  /** Held coins with their 24h change; null when holdings could not be read. */
  coins: HeldCoin[] | null;
  /** What was skipped and why, in words with no secrets. */
  notes: string[];
};

/** The vote a broken rule got, or why it got none. squadDraftId is the stored draft the alert links to. */
export type VoteResult = { status: "drafted" | "already_open"; squadDraftId: string | null } | { status: "none"; reason: string };

export type ProcessDeps = {
  world(treasury: WatchedTreasury): Promise<TreasuryWorld>;
  state: WatchStateStore;
  alerts: AlertStore;
  /** The newest headlines about a coin; may throw (the alert goes without news). */
  news(coinId: string): Promise<Headline[]>;
  /** Drafts (or finds) the vote for a broken rule. Never throws: a refusal says why. */
  vote(treasury: WatchedTreasury, ruleId: string): Promise<VoteResult>;
  explain(draft: AlertDraft): Promise<string>;
  /** Switches a rule off (a price-level rule after it fired). Idempotent: a tick run again calls it again. */
  disableRule(treasury: WatchedTreasury, ruleId: string): Promise<void>;
  telegram: TelegramPoster;
  /** The link to a drafted vote, from the stored draft's id; null when it can't be found. */
  voteUrl(squadDraftId: string): Promise<string | null>;
  appBaseUrl: string;
  /** The Telegram Mini App link (TELEGRAM_MINIAPP_URL), for the Vote button; null or absent: the vote page link. */
  miniAppUrl?: string | null;
  /** Unix milliseconds. */
  now(): number;
  /** A fresh owner token for each time a treasury is taken. */
  newOwner(): string;
  /** How long a treasury's lease lasts: longer than its time limit, so a live tick never loses it. */
  leaseTtlMs: number;
};

/** Handed to a treasury's work: it throws once the treasury's time is up, so a late finisher makes no side effect. */
export type TickContext = { assertLive(): void };

export type TreasuryResult = {
  treasuryId: string;
  address: string;
  network: SolanaNetwork;
  /** busy: another tick (pnpm watch or the cron route) holds this treasury; it is left to that tick. */
  status: "ok" | "error" | "timeout" | "busy";
  /** Why it failed, in words with no secrets. */
  error?: string;
  /** Alerts made this tick. */
  alerts: number;
  /** Alerts posted to Telegram this tick (new ones and retries). */
  posted: number;
  postFailed: number;
  /** First read of this treasury's payments: no alerts, only a baseline. */
  baseline: boolean;
  /** New payments beyond what one tick alerts: they come on the next ticks. */
  deferredPayments: number;
  notes: string[];
};

export const emptyResult = (t: WatchedTreasury): TreasuryResult => ({
  treasuryId: t.id,
  address: t.address,
  network: t.network,
  status: "ok",
  alerts: 0,
  posted: 0,
  postFailed: 0,
  baseline: false,
  deferredPayments: 0,
  notes: [],
});

const withVote = (draft: AlertDraft, result: VoteResult): AlertDraft => {
  const fact: VoteFact = result.status === "none" ? result : { status: result.status };
  const facts = draft.facts as RuleFacts;
  return { ...draft, facts: { ...facts, vote: fact }, squadDraftId: result.status === "none" ? null : result.squadDraftId };
};

/**
 * One treasury, one tick: read it, find what changed since last time, explain
 * each change, store the alerts, post them to its Telegram group, and only
 * then move the baseline forward. Storing before posting and the baseline
 * last means a tick that dies half way is simply run again: the alerts it
 * stored are not made twice (their keys come from the stored baseline), and a
 * post that never happened is retried.
 */
export function createTreasuryProcessor(deps: ProcessDeps) {
  const processTreasury = async function (treasury: WatchedTreasury, ctx: TickContext): Promise<TreasuryResult> {
    const result = emptyResult(treasury);
    const nowMs = deps.now();
    // One tick per treasury at a time: two (pnpm watch and the cron route) would draft and post twice.
    const owner = deps.newOwner();
    if (!(await deps.state.claim(treasury.id, owner, new Date(nowMs), deps.leaseTtlMs))) {
      return { ...result, status: "busy", notes: ["Another tick is reading this treasury."] };
    }
    try {
      return await work(treasury, ctx, result, nowMs);
    } finally {
      await deps.state.release(treasury.id, owner).catch(() => undefined);
    }
  };

  async function work(treasury: WatchedTreasury, ctx: TickContext, result: TreasuryResult, nowMs: number): Promise<TreasuryResult> {
    const state = await deps.state.get(treasury.id);
    const world = await deps.world(treasury);
    ctx.assertLive();
    result.notes.push(...world.notes);

    const drafts: AlertDraft[] = [];

    let cursor = state?.paymentCursor ?? null;
    if (world.payments) {
      const found = detectPaymentsOut(treasury.id, world.payments, cursor);
      drafts.push(...found.alerts);
      cursor = found.cursor;
      result.baseline = found.baseline;
      result.deferredPayments = found.deferred;
    }

    if (world.coins) {
      const moves = detectPriceMoves(treasury.id, world.coins, new Date(nowMs));
      drafts.push(...(await Promise.all(moves.map(async ({ coin, draft }) => withNews(draft, coin, deps.news)))));
    }

    const previous = state?.ruleStatuses ?? {};
    const { changes: detected, next } = detectRuleChanges(previous, world.rules);
    // A price-level rule that is still on although its last stored status is "broken" fired on an earlier tick, and
    // switching it off did not finish. It is switched off now, whatever it reads today, and makes no new alert.
    const pending = world.rules.filter((r) => r.oneShot && previous[r.id] === "broken").map((r) => r.id);
    const changes = detected.filter((c) => !pending.includes(c.reading.id));
    for (const change of changes) {
      const draft = ruleAlertDraft(treasury.id, change, state?.lastTickAt ?? null);
      ctx.assertLive();
      drafts.push(change.kind === "rule_broken" ? withVote(draft, await deps.vote(treasury, change.reading.id)) : draft);
    }

    const explained = await Promise.all(drafts.map(async (d) => ({ ...d, body: withTurnedOffNote(await deps.explain(d), d.facts) })));
    ctx.assertLive();

    const chatId = await deps.telegram.groupOf(treasury.id);
    const initial = (kind: AlertDraft["kind"]): TelegramStatus => (!isPostedToTelegram(kind) ? "not_posted" : chatId === null ? "not_linked" : "pending");
    const stored = await deps.alerts.insertNew(treasury.id, explained.map((a): AlertToStore => ({ ...a, telegramStatus: initial(a.kind) })));
    result.alerts = stored.length;

    // A price-level rule fires once: off after its alert is stored. The firing is written down first (its status "broken"
    // goes into the stored baseline, which is otherwise unchanged), so a switch-off that fails is retried by a later tick
    // (see pending above) even if the price has recovered; a tick that died before this runs again and makes the same alert key.
    // Once off, the rule leaves the statuses, so turning it on starts afresh.
    const fired = changes.filter((c) => c.kind === "rule_broken" && c.reading.oneShot).map((c) => c.reading.id);
    if (fired.length > 0) {
      ctx.assertLive();
      await deps.state.save({
        treasuryId: treasury.id,
        paymentCursor: state?.paymentCursor ?? null,
        ruleStatuses: { ...previous, ...Object.fromEntries(fired.map((id) => [id, "broken" as const])) },
        lastTickAt: state?.lastTickAt ?? null,
      });
    }
    for (const id of [...fired, ...pending]) {
      ctx.assertLive();
      await deps.disableRule(treasury, id);
      delete next[id];
    }

    if (chatId !== null) {
      const due = await deps.alerts.awaitingPost(treasury.id, nowMs - NEW_WINDOW_MS);
      // A group that follows several treasuries sees which one each alert is about.
      const heading = due.length > 0 && (await deps.telegram.groupSize(chatId).catch(() => 1)) > 1 ? treasuryHeading(treasuryLabel(treasury)) : null;
      for (const alert of due) {
        ctx.assertLive();
        if (await post(deps, treasury, chatId, alert, heading)) result.posted += 1;
        else result.postFailed += 1;
      }
    }

    ctx.assertLive();
    await deps.state.save({ treasuryId: treasury.id, paymentCursor: cursor, ruleStatuses: next, lastTickAt: new Date(nowMs) });
    return result;
  }

  return processTreasury;
}

/** A price move with its newest headlines (CoinGecko news); without them when the lookup fails. */
async function withNews(draft: AlertDraft, coin: HeldCoin, news: ProcessDeps["news"]): Promise<AlertDraft> {
  if (!coin.coinId || draft.facts.kind !== "price_move") return draft;
  const headlines = await news(coin.coinId).catch(() => [] as Headline[]);
  if (headlines.length === 0) return draft;
  return { ...draft, facts: { ...draft.facts, headlines: headlines.slice(0, 2) }, source: SOURCE_PRICE_NEWS };
}

/** Posts one stored alert; the outcome is stored (posted with its message id, or one more failed try). */
async function post(deps: ProcessDeps, treasury: WatchedTreasury, chatId: number, alert: StoredAlert, heading: string | null): Promise<boolean> {
  try {
    const voteUrl = alert.squadDraftId ? await deps.voteUrl(alert.squadDraftId) : null;
    const text = telegramText(
      { title: alert.title, body: alert.body, source: alert.source, facts: alert.facts as AlertFacts },
      { voteUrl, alertsUrl: alertsTabUrl(deps.appBaseUrl, treasury.address, treasury.network), voteWarning: treasury.network === "mainnet" ? MAINNET_VOTE_WARNING : null, heading },
    );
    // The Vote and Open in Squads buttons, under a rule alert that links a drafted vote.
    const buttons = alert.squadDraftId && voteUrl ? voteButtons({ appBaseUrl: deps.appBaseUrl, miniAppUrl: deps.miniAppUrl ?? null }, { draftId: alert.squadDraftId, address: treasury.address, network: treasury.network }) : [];
    const messageId = await deps.telegram.post(chatId, text, buttons);
    await deps.alerts.markPosted(alert.id, messageId, chatId);
    return true;
  } catch {
    await deps.alerts.setStatus(alert.id, afterFailedPost(alert.telegramStatus)).catch(() => undefined);
    return false;
  }
}
