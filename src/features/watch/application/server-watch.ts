import "server-only";

import { generateText } from "ai";

import { getModel } from "@/features/agent/application/get-model";
import { ruleSnapshotFrom } from "@/features/rules/application/rule-snapshot";
import { checkTreasuryRules } from "@/features/rules/application/treasury-rules";
import { hasPriceLevel, parseCheck } from "@/features/rules/domain/check";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import { readMiniAppUrl } from "@/features/telegram/data/telegram-env";
import { describeFailure } from "@/features/treasury/application/failure-message";
import { getCachedSources } from "@/features/treasury/application/server-dashboard";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { createServerCoinGeckoClient } from "@/features/treasury/data/coingecko/server-client";
import { latestNews } from "@/features/treasury/domain/news-feed";
import { latestPaymentsOut } from "@/features/treasury/domain/payments";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";
import { draftVoteForRule } from "@/features/vote-drafts/application/server-vote-drafts";
import { SquadDraftRepository } from "@/features/vote-drafts/data/squad-draft-repository";

import { AlertRepository } from "../data/alert-repository";
import { createTelegramPoster } from "../data/telegram-poster";
import { readAppBaseUrl } from "../data/watch-env";
import { WatchStateRepository } from "../data/watch-state-repository";
import type { Headline } from "../domain/alert";
import { createExplainer, type Narrate } from "./explain-alert";
import { heldCoins } from "./held-coins";
import { createTreasuryProcessor, type ProcessDeps, type TreasuryResult, type TreasuryWorld, type VoteResult } from "./process-treasury";
import { runWatchTick, TREASURY_LEASE_MS, type TickDeps, type TickFilter, type TickSummary } from "./run-watch-tick";

/** The model gets this long to write two sentences; after that the template speaks. */
const NARRATE_TIMEOUT_MS = 15_000;
const HEADLINES_PER_ALERT = 2;
const noVoteReason = (network: WatchedTreasury["network"]) =>
  `Thresh couldn't reach Solana ${network} to draft a vote just now. It will say so again if the rule is still broken on a later check.`;

const narrate: Narrate = async ({ instructions, prompt }) => {
  const { text } = await generateText({
    model: getModel("fast"),
    instructions,
    messages: [{ role: "user", content: prompt }],
    timeout: { totalMs: NARRATE_TIMEOUT_MS },
    maxRetries: 0,
  });
  return text;
};

/** Everything one tick reads about a treasury, on the same sources the dashboard and the Rules tab use. */
async function readWorld(treasury: WatchedTreasury, rules: RuleRepository): Promise<TreasuryWorld> {
  const sources = getCachedSources(treasury.address, treasury.network);
  const notes: string[] = [];

  const stored = await rules.listByTreasury(treasury.id);
  const oneShot = new Set(stored.filter((r) => { const parsed = parseCheck(r.check); return parsed.ok && hasPriceLevel(parsed.check); }).map((r) => r.id));
  const checked = await checkTreasuryRules({ snapshot: (_t, options) => ruleSnapshotFrom(sources, options) }, treasury, stored);
  const readings = checked.rows.flatMap((r) =>
    r.result ? [{ id: r.id, text: r.text, status: r.result.status, now: r.result.now, detail: r.result.detail, oneShot: oneShot.has(r.id) }] : [],
  );

  const holdings = await sources.holdings.catch((error: unknown) => {
    notes.push(`Holdings: ${describeFailure(error)}`);
    return null;
  });
  const coins = holdings ? heldCoins(holdings, treasury.network) : null;

  let payments: TreasuryWorld["payments"] = null;
  if (!sources.transfers || !sources.transferPrices) {
    notes.push("Payments: not read on devnet (CoinGecko has no onchain data there).");
  } else {
    try {
      const [window, prices] = await Promise.all([sources.transfers, sources.transferPrices]);
      payments = latestPaymentsOut(window.transfers, prices, { complete: !window.truncated }, window.transfers.length);
    } catch (error) {
      notes.push(`Payments: ${describeFailure(error)}`);
    }
  }
  return { rules: readings, payments, coins, notes };
}

async function voteFor(treasury: WatchedTreasury, ruleId: string, drafts: SquadDraftRepository): Promise<VoteResult> {
  try {
    const outcome = await draftVoteForRule({ address: treasury.address, network: treasury.network }, ruleId);
    if (outcome.status === "refused") return { status: "none", reason: outcome.reason };
    const row = (await drafts.listByTreasury(treasury.id)).find((r) => r.proposalPda === outcome.draft.proposalPda);
    return { status: outcome.status, squadDraftId: row?.id ?? null };
  } catch {
    return { status: "none", reason: noVoteReason(treasury.network) };
  }
}

/** The tick on the real services: Neon, CoinGecko, Solana, the model, Telegram. Built per tick. */
export function createServerTickDeps(onResult?: (result: TreasuryResult) => void, only?: TickFilter): TickDeps {
  const db = createServerDb();
  const treasuries = new TreasuryRepository(db);
  const rules = new RuleRepository(db);
  const alerts = new AlertRepository(db);
  const state = new WatchStateRepository(db);
  const drafts = new SquadDraftRepository(db);
  const coingecko = createServerCoinGeckoClient();

  const deps: ProcessDeps = {
    world: (treasury) => readWorld(treasury, rules),
    state,
    alerts,
    news: async (coinId): Promise<Headline[]> =>
      latestNews([{ symbol: coinId, items: await coingecko.getNews({ coinId }) }], HEADLINES_PER_ALERT).map((n) => ({ title: n.title, sourceName: n.sourceName })),
    vote: (treasury, ruleId) => voteFor(treasury, ruleId, drafts),
    explain: createExplainer(narrate),
    firedRules: async (treasury) =>
      (await rules.firedSinceArmed(treasury.id)).flatMap((r) => {
        const parsed = parseCheck(r.check);
        return parsed.ok && hasPriceLevel(parsed.check) ? [r.id] : [];
      }),
    disableRule: async (treasury, ruleId) => {
      await rules.disable(treasury.id, ruleId);
    },
    telegram: createTelegramPoster(new TelegramRepository(db)),
    voteUrl: (id) => alerts.draftUrl(id),
    appBaseUrl: readAppBaseUrl(),
    miniAppUrl: readMiniAppUrl(),
    now: Date.now,
    newOwner: () => crypto.randomUUID(),
    leaseTtlMs: TREASURY_LEASE_MS,
  };
  return {
    treasuries: () => treasuries.list(),
    process: createTreasuryProcessor(deps),
    recordError: (treasury, message) => state.saveError(treasury.id, message),
    now: Date.now,
    onResult,
    ...(only ? { only } : {}),
  };
}

/** One tick of the watch loop on the real services (the runner script and the cron route call this); only limits it to one treasury. */
export function runServerWatchTick(onResult?: (result: TreasuryResult) => void, only?: TickFilter): Promise<TickSummary> {
  return runWatchTick(createServerTickDeps(onResult, only));
}
