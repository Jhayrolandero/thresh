import "server-only";

import { modelSettingsRepository } from "@/features/agent/application/server-model-settings";
import { readRegisteredProviders, readRoleEnvValue } from "@/features/agent/data/ai-env";
import { createServerCoinGeckoClient } from "@/features/treasury/data/coingecko/server-client";
import { createServerSolanaRpc } from "@/features/treasury/data/solana/server-rpc";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { KeyInfo } from "@/features/treasury/domain/key-info";
import { MIN_MAINNET_PROPOSER_LAMPORTS } from "@/features/vote-drafts/application/draft-vote";
import { formatSol } from "@/features/vote-drafts/domain/draft-size";
import { readProposerAddress } from "@/features/vote-drafts/data/draft-env";
import { watchIntervalMs, watchIntervalPhrase } from "@/features/watch/domain/watch-interval";

import type { ActivityFilterId } from "../domain/activity";
import { USERS_PAGE_SIZE } from "../domain/admin-query";
import { solAmount } from "../domain/format";
import { describeSetup } from "../domain/setup-vars";
import type { HeliusUsage } from "../domain/helius-usage";
import {
  alertCountsView,
  draftView,
  eventView,
  failedPostView,
  linkView,
  userView,
  watchRowView,
  type AlertCountsView,
  type DraftView,
  type EventView,
  type FailedPostView,
  type LinkView,
  type UserView,
  type WatchRowView,
} from "./admin-views";
import { aiModelsView, type AiModelsView } from "./ai-models-view";
import { opsRepository } from "./server-ops";
import { createHeliusAdminClient } from "../data/helius-admin-client";
import { readHeliusProjectId } from "../data/helius-admin-env";
import { readHeliusKey } from "@/features/history/data/helius-env";

/**
 * One loader per section of the admin page, each on its own so a failing one shows "Couldn't read this"
 * while the rest load. Each reads the clock once; a number that can't be read throws, it is never filled in.
 */

/** The tiles count everyone; the table is one page of the wallets that match the search. */
export type UsersData = {
  tiles: { total: number; active24h: number; newThisWeek: number; treasuriesWatched: number };
  users: UserView[];
  /** How many wallets match the search, over all pages. */
  matching: number;
  pageSize: number;
};
export async function loadUsers(search: string, page: number): Promise<UsersData> {
  const now = Date.now();
  const ops = opsRepository();
  const [tiles, found] = await Promise.all([ops.userTiles(now), ops.listUsers({ search, page, pageSize: USERS_PAGE_SIZE })]);
  return { tiles, users: found.rows.map((u) => userView(u, now)), matching: found.matching, pageSize: USERS_PAGE_SIZE };
}

export type ActivityData = { rows: EventView[]; hasMore: boolean };
export async function loadActivity(filter: ActivityFilterId, page: number): Promise<ActivityData> {
  const now = Date.now();
  const result = await opsRepository().listActivity(filter, page);
  return { rows: result.rows.map((e) => eventView(e, now)), hasMore: result.hasMore };
}

export type WatchLoopData = { pace: string; rows: WatchRowView[] };
export async function loadWatchLoop(): Promise<WatchLoopData> {
  const now = Date.now();
  const rows = await opsRepository().watchLoop();
  return { pace: watchIntervalPhrase(watchIntervalMs(process.env.WATCH_INTERVAL_MS)), rows: rows.map((r) => watchRowView(r, now)) };
}

export type AlertsData = { counts: AlertCountsView; failed: FailedPostView[] };
export async function loadAlerts(): Promise<AlertsData> {
  const now = Date.now();
  const ops = opsRepository();
  const [counts, failed] = await Promise.all([ops.alertStatusCounts(), ops.newestFailedPosts()]);
  return { counts: alertCountsView(counts), failed: failed.map((r) => failedPostView(r, now)) };
}

export type TelegramData = { links: LinkView[]; pending: number; expired: number };
export async function loadTelegram(): Promise<TelegramData> {
  const ops = opsRepository();
  const [links, actions] = await Promise.all([ops.telegramLinks(), ops.telegramActionCounts(Date.now())]);
  return { links: links.map(linkView), ...actions };
}

export type DraftsData = { counts: { pending: number; submitted: number; failed: number }; rows: DraftView[] };
export async function loadDrafts(): Promise<DraftsData> {
  const now = Date.now();
  const ops = opsRepository();
  const [counts, rows] = await Promise.all([ops.draftStatusCounts(), ops.recentDrafts()]);
  const n = (status: string) => counts.get(status) ?? 0;
  return { counts: { pending: n("pending"), submitted: n("submitted"), failed: n("failed") }, rows: rows.map((r) => draftView(r, now)) };
}

export type ProposerView = {
  network: SolanaNetwork;
  /** Null: the secret for this network is not set (or not usable). */
  address: string | null;
  /** Null: not set, or the balance could not be read. */
  sol: string | null;
  balanceUnreadable: boolean;
  low: boolean;
  /** Set when low: why Thresh can't draft here. */
  warning: string | null;
};
const lowWarning = `Thresh can't draft mainnet votes under ${formatSol(MIN_MAINNET_PROPOSER_LAMPORTS)}.`;
/** The artboard's order: devnet (what the demo runs on), then mainnet. */
const PROPOSER_NETWORKS: readonly SolanaNetwork[] = ["devnet", "mainnet"];

export async function loadProposers(): Promise<ProposerView[]> {
  return Promise.all(
    PROPOSER_NETWORKS.map(async (network): Promise<ProposerView> => {
      const address = readProposerAddress(network);
      if (!address) return { network, address: null, sol: null, balanceUnreadable: false, low: false, warning: null };
      try {
        const lamports = await createServerSolanaRpc(network).getBalance(address);
        const low = network === "mainnet" && lamports < MIN_MAINNET_PROPOSER_LAMPORTS;
        return { network, address: shortenAddress(address), sol: solAmount(lamports), balanceUnreadable: false, low, warning: low ? lowWarning : null };
      } catch {
        return { network, address: shortenAddress(address), sol: null, balanceUnreadable: true, low: false, warning: null };
      }
    }),
  );
}

export const loadKeyInfo = (): Promise<KeyInfo> => createServerCoinGeckoClient().getKeyInfo();

/** Null: HELIUS_PROJECT_ID is not set. Any other failure throws (the section shows it as unreadable). */
export async function loadHeliusUsage(): Promise<HeliusUsage | null> {
  const projectId = readHeliusProjectId();
  if (!projectId) return null;
  return createHeliusAdminClient({ apiKey: readHeliusKey(), projectId, fetch: (url, init) => fetch(url, init) }).getUsage();
}

export const loadSetup = () => describeSetup(process.env);

/** Per model role: what is in use and where it comes from, read fresh (not from this process's 30 s cache). */
export async function loadAiModels(): Promise<AiModelsView> {
  const rows = await modelSettingsRepository().list();
  return aiModelsView({
    rows,
    envValue: (role) => readRoleEnvValue(role),
    registered: Object.keys(readRegisteredProviders()),
    nowMs: Date.now(),
  });
}
