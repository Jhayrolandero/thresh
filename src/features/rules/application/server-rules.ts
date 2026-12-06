import "server-only";

import { getModel } from "@/features/agent/application/get-model";
import { describeFailure } from "@/features/treasury/application/failure-message";
import { getCachedSources } from "@/features/treasury/application/server-dashboard";
import type { TreasurySources } from "@/features/treasury/application/treasury-sources";
import { createServerCoinGeckoClient } from "@/features/treasury/data/coingecko/server-client";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { WatcherRepository } from "@/features/treasury/data/db/watcher-repository";
import { sidebarTreasuries, type SidebarDeps, type SidebarTreasuries } from "@/features/treasury/application/sidebar-treasuries";
import { PUBLIC_TREASURIES } from "@/features/treasury/domain/public-treasuries";
import type { Owner } from "@/features/auth/domain/owner";
import { backfillKnownLabels } from "@/features/treasury/application/rename-treasury";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { RuleRepository } from "../data/rule-repository";
import { sameCheck } from "../domain/rule";
import type { RuleSnapshot } from "../domain/snapshot";
import { compileRule, type CompileResult } from "./compile-rule";
import type { GuardDeps } from "./manage-rules";
import { createTokenResolver } from "./resolve-swap-token";
import type { OnboardRules } from "./onboarding-rules";
import { suggestRuleCards } from "./suggest-rule-cards";
import { writeStarterRules } from "./write-starter-rules";
import { ruleSnapshotFrom } from "./rule-snapshot";
import { checkTreasuryRules, getTreasuryRules, type SnapshotLoader, type TreasuryRules } from "./treasury-rules";

/** Reading holdings and transfers for the rule cards may not hold up the chat. */
const SUGGEST_TIMEOUT_MS = 20_000;

function repositories() {
  const db = createServerDb();
  return { treasuries: new TreasuryRepository(db), rules: new RuleRepository(db) };
}

/** The rules are checked on the dashboard's own reads (cached per treasury for a minute). */
const loadSnapshot: SnapshotLoader = (treasury, options) =>
  ruleSnapshotFrom(getCachedSources(treasury.address, treasury.network), options);

const heldCoinsOf = (snapshot: RuleSnapshot) => (snapshot.holdings.status === "ok" ? new Set(snapshot.holdings.data.coins.map((c) => c.symbol)) : null);

export type Target = { address: string; network: SolanaNetwork };

/**
 * A watched treasury's rules, checked now; null when it is not watched. Pass
 * the dashboard's sources to check them on exactly what the dashboard shows.
 */
export function getServerTreasuryRules(target: Target, sources?: TreasurySources): Promise<TreasuryRules | null> {
  const snapshot: SnapshotLoader = sources ? (_t, options) => ruleSnapshotFrom(sources, options) : loadSnapshot;
  return getTreasuryRules({ ...repositories(), snapshot }, target);
}

/**
 * What the sidebar lists for this visitor (see sidebarTreasuries): their own treasuries, then the public examples.
 * Known public treasuries still on the default label get their name here (idempotent).
 */
export async function listSidebarTreasuries(owner: Owner | null, isMember: SidebarDeps["isMember"]): Promise<SidebarTreasuries> {
  const { treasuries } = repositories();
  const watchers = new WatcherRepository(createServerDb());
  const found = await sidebarTreasuries(
    {
      watchedBy: (who) => watchers.listTreasuries(who),
      all: () => treasuries.list(),
      exampleRows: (examples) =>
        treasuries.listByAddresses(
          examples.map((e) => e.address),
          "mainnet",
        ),
      isMember,
      examples: PUBLIC_TREASURIES,
    },
    owner,
  );
  const named = new Map(
    (await backfillKnownLabels({ treasuries }, [...found.yours, ...found.examples.flatMap((e) => (e.treasury ? [e.treasury] : []))]).catch(() => [])).map((row) => [row.id, row]),
  );
  return {
    yours: found.yours.map((row) => named.get(row.id) ?? row),
    examples: found.examples.map((e) => ({ ...e, treasury: e.treasury ? (named.get(e.treasury.id) ?? e.treasury) : null })),
  };
}

/** The visitor (a wallet, or a guest) watches the treasury: it is listed in their sidebar. Watching again changes nothing. */
export function recordWatcher(treasuryId: string, owner: Owner): Promise<void> {
  return new WatcherRepository(createServerDb()).add(treasuryId, owner);
}

/** The address's saved label on each network it is watched on. */
export async function watchedLabels(address: string): Promise<Partial<Record<SolanaNetwork, string>>> {
  const rows = await repositories().treasuries.listByAddress(address);
  return Object.fromEntries(rows.flatMap((t) => (t.label ? [[t.network, t.label]] : [])));
}

/** The address on every network it is watched on. */
export function watchedTreasuriesAt(address: string): Promise<WatchedTreasury[]> {
  return repositories().treasuries.listByAddress(address);
}

/** How many of a treasury's rules are broken right now. */
export async function brokenRuleCount(treasury: WatchedTreasury): Promise<number> {
  const rules = await repositories().rules.listByTreasury(treasury.id);
  if (!rules.some((r) => r.enabled)) return 0;
  const checked = await checkTreasuryRules({ snapshot: loadSnapshot }, treasury, rules);
  return checked.rows.filter((r) => r.result?.status === "broken").length;
}

/** The rule cards after a watchable result: the member's own, and starter rules the model writes for this treasury, checked on its data. */
export async function suggestRules(target: Target, proposals: readonly CompileResult[]): Promise<OnboardRules> {
  const sources = getCachedSources(target.address, target.network);
  const resolveToken = createTokenResolver(createServerCoinGeckoClient());
  const build = suggestRuleCards({
    proposals,
    readSnapshot: (options) => ruleSnapshotFrom(sources, options),
    writeStarters: (snapshot, ownChecks) =>
      writeStarterRules({
        snapshot,
        ownChecks,
        model: () => getModel("fast"),
        compile: (text, abortSignal) =>
          compileRule({ text, model: getModel("fast"), heldCoins: heldCoinsOf(snapshot), snapshot, resolveToken, abortSignal }),
      }),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<OnboardRules>((resolve) => {
    timer = setTimeout(() => resolve({ status: "unavailable", reason: "Reading the holdings for rule ideas took too long." }), SUGGEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([build, timeout]);
  } catch (error) {
    return { status: "unavailable", reason: describeFailure(error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Rule ideas for the chat: the same starter-rule pipeline as the onboarding cards (nothing of the member's own),
 * without the ideas the treasury already has as rules, so a saved suggestion is never "already has that rule".
 */
export async function suggestNewRules(target: Target): Promise<OnboardRules> {
  const found = await suggestRules(target, []);
  if (found.status !== "ok") return found;
  const { treasuries, rules } = repositories();
  const treasury = await treasuries.get(target.address, target.network);
  if (!treasury) return found;
  const existing = await rules.listByTreasury(treasury.id);
  return { ...found, cards: found.cards.filter((c) => c.check === null || !existing.some((r) => sameCheck(r.check, c.check))) };
}

/**
 * Compiles a rule typed on the Rules tab, with the coins the treasury holds as context. A price-level rule whose terms
 * need the 7-day history is judged on the snapshot read with it, as Save reads it (guard and compile share treasurySnapshot).
 */
export async function compileRuleFor(target: Target, text: string): Promise<CompileResult> {
  const snapshot = await treasurySnapshot(target, { needsHistory: false });
  return compileRule({
    text,
    model: getModel("fast"),
    heldCoins: heldCoinsOf(snapshot),
    snapshot,
    readHistory: () => treasurySnapshot(target, { needsHistory: true }),
    resolveToken: createTokenResolver(createServerCoinGeckoClient()),
  });
}

/** The treasury as the watch tick reads it now, on the dashboard's own sources: what a price-level rule is held to. */
export const treasurySnapshot = (target: Target, options: { needsHistory: boolean }): Promise<RuleSnapshot> =>
  ruleSnapshotFrom(getCachedSources(target.address, target.network), options);

/** What saving or turning on a rule needs: the repositories, and the snapshot a price-level rule is held to. */
export const ruleGuardDeps = (): GuardDeps => ({ ...repositories(), snapshot: treasurySnapshot });

export { repositories as ruleRepositories };
