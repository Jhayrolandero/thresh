import { createUIMessageStream, createUIMessageStreamResponse, type LanguageModel } from "ai";
import { z } from "zod";

import type { CompileResult } from "@/features/rules/application/compile-rule";
import type { OnboardRules } from "@/features/rules/application/onboarding-rules";
import { createTokenResolver } from "@/features/rules/application/resolve-swap-token";
import { suggestNewRules, suggestRules, treasurySnapshot } from "@/features/rules/application/server-rules";
import { readServerHoldingsSnapshot } from "@/features/treasury/application/server-holdings-snapshot";
import { loadTokenPools } from "@/features/treasury/application/get-dashboard";
import { getAlertHistory } from "@/features/watch/application/server-alerts";
import { recordAfterResponse } from "@/features/ops/application/server-activity";
import { renameServerTreasuriesAt } from "@/features/treasury/application/server-treasuries";
import { createServerCoinGeckoClient } from "@/features/treasury/data/coingecko/server-client";
import { readServerHoldings } from "@/features/treasury/data/coingecko/server-holdings";
import { createServerSolanaRpc } from "@/features/treasury/data/solana/server-rpc";
import { draftVoteForRule, listRulesAt, listVoteStatus, voteRefusalFor } from "@/features/vote-drafts/application/server-vote-drafts";
import { checkEditRightsFor, resolveWatchOwner, sessionFromRequest } from "@/features/auth/application/server-auth";
import { EditRefusedError, rowsAt } from "@/features/auth/domain/edit-rights";
import { squadsVaultIndex } from "@/features/treasury/data/solana/squads";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { findMemberSquads } from "@/features/treasury/data/solana/member-squads";

import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";

import { readThreshWalletAddresses } from "../data/thresh-wallets";
import { getModel } from "../application/get-model";
import { runOnboarding } from "../application/onboarding-agent";
import type { OnboardingDeps } from "../application/onboarding-session";
import { MAX_CHAT_TEXT, sanitizeChat } from "../domain/chat-history";
import { watchTarget, watchedAs, type WatchTarget } from "../domain/onboarding";
import type { OnboardUIMessage } from "./onboard-message";

/** The conversation a useChat/DefaultChatTransport body carries. sanitizeChat keeps only the user and assistant text. */
export const chatMessagesSchema = z
  .array(
    z.object({
      role: z.string(),
      parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    }),
  )
  .min(1);

/** The useChat/DefaultChatTransport body: the whole conversation. */
const requestBody = z.object({
  messages: chatMessagesSchema,
  /** The network of the Squad card the message came from ("Check this Squad"); typed addresses leave it out. */
  network: z.enum(SOLANA_NETWORKS).optional(),
});

export type OnboardHandlerDeps = {
  /** The agent's deps for this request's logged-in wallet (null: nobody logged in). */
  deps: (wallet: string | null) => OnboardingDeps;
  model: () => LanguageModel;
  /** Rule cards for a treasury that can be watched; without it, no cards are sent. */
  suggest?: (target: WatchTarget, proposals: readonly CompileResult[]) => Promise<OnboardRules>;
  /** The logged-in wallet of a request (its session cookie); without it nobody is logged in. */
  wallet?: (request: Request) => string | null;
  /**
   * What that wallet may do with what the turn found: add rules (a member of its Squad, or the wallet
   * itself), and the Squad it links to after the on-chain check. Watching needs nothing. Without it,
   * nobody gets rules and the page's own claim is sent back unchecked (the save checks it again).
   */
  access?: (wallet: string | null, watch: WatchTarget, claim: string | null) => Promise<{ canAddRules: boolean; multisigAddress: string | null }>;
};

/** Builds the POST handler. Injected deps keep it testable without network or env. */
export function createOnboardHandler({ deps, model, suggest, wallet: walletOf, access }: OnboardHandlerDeps) {
  return async function handleOnboard(request: Request): Promise<Response> {
    const chat = await readChat(request);
    if (chat === null) return Response.json({ error: "Send a message to Thresh." }, { status: 400 });
    if (chat.text.length > MAX_CHAT_TEXT) return Response.json({ error: "That message is too long." }, { status: 400 });
    const wallet = walletOf?.(request) ?? null;

    const stream = createUIMessageStream<OnboardUIMessage>({
      execute: async ({ writer }) => {
        // One text part per model call that writes an answer; the page shows the last.
        const textIds = new Set<string>();
        const run = await runOnboarding({
          text: chat.text,
          history: chat.history,
          deps: deps(wallet),
          network: chat.network,
          model,
          abortSignal: request.signal,
          onStep: (step) => writer.write({ type: "data-step", id: step.id, data: step }),
          onText: (step, delta) => {
            const id = `text-${step}`;
            if (!textIds.has(id)) {
              textIds.add(id);
              writer.write({ type: "text-start", id });
            }
            writer.write({ type: "text-delta", id, delta });
          },
        });
        for (const id of textIds) writer.write({ type: "text-end", id });
        const outcome = {
          result: run.result,
          agent: run.agent,
          ...(run.undecidedLine ? { undecidedLine: run.undecidedLine } : {}),
          ...(run.reply ? { reply: run.reply } : {}),
        };
        writer.write({ type: "data-outcome", id: "outcome", data: outcome });
        if (run.renamed?.length) writer.write({ type: "data-renamed", id: "renamed", data: run.renamed });
        if (run.votes?.length) writer.write({ type: "data-votes", id: "votes", data: run.votes.map((v) => ({ status: v.status, draft: v.draft })) });
        if (run.squads) writer.write({ type: "data-squads", id: "squads", data: run.squads });
        // After the answer: the starter rules and the member's own, checked on the treasury's data.
        const target = watchTarget(run.result);
        if (target && run.result) {
          // Anyone may watch; the suggested rules need a member. The claim: the multisig the checks found (inspected, or traced by Squads activity).
          const claim = watchedAs(run.result).multisigAddress ?? run.vaultLink ?? null;
          const rights = access ? await access(wallet, target, claim).catch(() => ({ canAddRules: false, multisigAddress: claim })) : { canAddRules: false, multisigAddress: claim };
          writer.write({ type: "data-access", id: "access", data: { canWatch: true, loggedIn: wallet !== null, ...rights } });
        }
        if (suggest && target && !request.signal.aborted) {
          writer.write({ type: "data-rules", id: "rules", data: await suggest(target, run.ruleProposals) });
        }
      },
      // Never forward raw errors: they can carry hosts or keys.
      onError: () => "Thresh hit an error. Try again.",
    });
    return createUIMessageStreamResponse({ stream });
  };
}

async function readChat(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  const parsed = requestBody.safeParse(body);
  if (!parsed.success) return null;
  const chat = sanitizeChat(parsed.data.messages);
  return chat && { ...chat, network: parsed.data.network };
}

/**
 * Real clients: Solana RPC per network from env, CoinGecko from COIN_GECKO_KEY. The changes the chat
 * can make (rename, draft a vote) need the logged-in wallet to be a member of each treasury's Squad,
 * checked on chain now; find_my_squads reads that wallet only.
 */
export function createServerOnboardingDeps(wallet: string | null = null): OnboardingDeps {
  const coingecko = createServerCoinGeckoClient();
  return {
    rpc: { mainnet: createServerSolanaRpc("mainnet"), devnet: createServerSolanaRpc("devnet") },
    // The run's signal cancels it too (deadline, or the user left).
    getHoldings: readServerHoldings,
    // Public halves only, derived from the proposer secrets on the server.
    threshWallets: readThreshWalletAddresses(),
    rename: async (address, label) => {
      const watched = rowsAt(address, await new TreasuryRepository(createServerDb()).listWatchedAt(address), squadsVaultIndex);
      for (const treasury of watched) {
        const check = await checkEditRightsFor(wallet, treasury, treasury);
        if (!check.ok) throw new EditRefusedError(check.error);
      }
      const outcome = await renameServerTreasuriesAt(address, label);
      if (outcome.status === "renamed") {
        recordAfterResponse(watched.filter((t) => outcome.networks.includes(t.network)).map((treasury) => ({ action: "rename" as const, wallet, treasury, detail: outcome.label })));
      }
      return outcome;
    },
    votes: {
      listRules: listRulesAt,
      draft: async (treasury, ruleId) => {
        const check = await checkEditRightsFor(wallet, treasury);
        if (!check.ok) throw new EditRefusedError(check.error);
        const outcome = await draftVoteForRule(treasury, ruleId);
        // A refused draft, or one that was already open, made nothing new.
        if (outcome.status === "drafted") recordAfterResponse({ action: "vote_draft", wallet, treasury });
        return outcome;
      },
    },
    voteRefusal: voteRefusalFor,
    resolveToken: createTokenResolver(coingecko),
    coingecko,
    // The same rule evaluation the dashboard shows; read-only.
    rules: listRulesAt,
    // More reads of the watched treasury (all read-only): its coins, pool depth, past alerts, votes, and rule ideas.
    holdingsSnapshot: (target, signal) => readServerHoldingsSnapshot(target.address, target.network, signal),
    tokenPools: (holdings) => loadTokenPools(coingecko, holdings),
    alertHistory: getAlertHistory,
    voteStatus: listVoteStatus,
    suggestRules: suggestNewRules,
    // A price-level rule compiled in the side chat on a treasury's page is held to the snapshot Save holds it to.
    ruleSnapshot: treasurySnapshot,
    wallet,
    squads: {
      // Rate limits are waited out by the search itself (it knows the public RPC's pace), not by the client.
      search: (network, member, signal) => findMemberSquads(createServerSolanaRpc(network, process.env, { rateLimitRetries: 0 }), network, member, { signal }),
      watched: async (vaults) => {
        const repo = new TreasuryRepository(createServerDb());
        const rows = await Promise.all(vaults.map((v) => repo.get(v.address, v.network)));
        return rows.flatMap((row) => (row ? [{ address: row.address, network: row.network, label: row.label }] : []));
      },
    },
  };
}

export const handleOnboardRequest = createOnboardHandler({
  deps: createServerOnboardingDeps,
  model: () => getModel("fast"),
  suggest: suggestRules,
  wallet: (request) => sessionFromRequest(request)?.wallet ?? null,
  access: async (wallet, watch, claim) => {
    // No trace here: the turn's own Squads activity is the claim; the save traces again if there is none.
    const owner = await resolveWatchOwner(watch, claim, { trace: false });
    const canAddRules = wallet ? (await checkEditRightsFor(wallet, watch, owner)).ok : false;
    return { canAddRules, multisigAddress: owner.multisigAddress };
  },
});
