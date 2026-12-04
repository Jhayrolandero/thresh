import { interpretCompile, resolveAction, type CompileResult, type CompileRuleInput } from "@/features/rules/application/compile-rule";
import type { TokenResolver } from "@/features/rules/application/resolve-swap-token";
import { CoinGeckoRateLimitError } from "@/features/treasury/data/coingecko/errors";
import { SolanaRpcRateLimitError } from "@/features/treasury/data/solana/errors";
import { inspectSolanaAccount } from "@/features/treasury/data/solana/inspect-account";
import type { SolanaRpc } from "@/features/treasury/data/solana/solana-rpc";
import { squadsActivity } from "@/features/treasury/data/solana/squads-activity";
import { extractCandidates, type AddressCandidate } from "@/features/treasury/domain/address-candidates";
import type { HoldingsSummary } from "@/features/treasury/domain/holding";
import type { AccountInspection, SolanaNetwork, SquadsActivity } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { LABEL_RULE_TEXT, LabelInputError, type RenameOutcome } from "@/features/treasury/application/rename-treasury";
import { parseLabel } from "@/features/treasury/domain/treasury-label";
import { DraftTransactionError } from "@/features/vote-drafts/data/draft-errors";
import type { ChatRule, DraftOutcome } from "@/features/vote-drafts/domain/vote-draft";

import { classifyOnboarding, undecidedReason, type Classification, type UndecidedReason } from "../domain/classify-onboarding";
import type { OnboardStep, OnboardToolName } from "../domain/onboarding";
import { DEVNET_HOLDINGS_LINE, THRESH_WALLET_LINE } from "../domain/onboarding-copy";
import {
  STEP_LABELS,
  type FailureReason,
  describeActivity,
  describeCandidates,
  describeFailure,
  describeHoldings,
  describeInspection,
} from "../domain/step-text";

/** Squads votes from chat (vote-drafts feature): rules at an address, and a draft for one of them. */
export type VoteChatDeps = {
  listRules(address: string): Promise<ChatRule[]>;
  draft(treasury: ChatRule["treasury"], ruleId: string): Promise<DraftOutcome>;
};

/** A vote drafted (or found open) this turn: the page shows its card. */
export type ChatVote = Extract<DraftOutcome, { draft: unknown }>;

/** What the chat's rename needs: the server renames every treasury watched at the address (the label is checked there too). */
export type RenameChatDep = (address: string, label: string) => Promise<RenameOutcome>;

/** A treasury renamed this turn. */
export type ChatRename = { label: string; networks: SolanaNetwork[] };

export type OnboardingDeps = {
  rpc: Record<SolanaNetwork, SolanaRpc>;
  /** Thresh's own wallet addresses (public halves only): never a treasury, never inspected. */
  threshWallets?: ReadonlySet<string>;
  /** Without it the chat has no rename tool. */
  rename?: RenameChatDep;
  /** Without it the chat has no vote tools. */
  votes?: VoteChatDeps;
  /** CoinGecko balances for a mainnet wallet. Only called for mainnet. The signal cancels the request. */
  getHoldings: (address: string, signal: AbortSignal) => Promise<HoldingsSummary>;
  /** Resolves the token a rule's swap action names (CoinGecko); without it such a rule is refused with the reason. */
  resolveToken?: TokenResolver;
  now?: () => number;
};

/** A tool run cut short because the run was stopped (deadline or the caller went away). */
export class OnboardingStoppedError extends Error {
  constructor() {
    super("The onboarding run was stopped.");
    this.name = "OnboardingStoppedError";
  }
}

type By = OnboardStep["by"];

/** What a tool returns when asked for something outside the rules; no row, no network call. */
export type Refusal = { refused: string };
/** A call that does not apply (e.g. balances of a token mint) or has no data (devnet): an answer, not an error. */
export type Skip = { skipped: string };

const WATCHABLE = new Set(["wallet", "squads_multisig"]);
/** Rules compiled from one message; more is a runaway model. */
const MAX_PROPOSALS = 4;

/**
 * One chat turn: the candidates from the user's latest message, every tool
 * call (each a row, run at most once per input), and the evidence they
 * produced. The model and the deterministic checks share it, so a fallback
 * reuses whatever the model already ran. Tools only accept addresses the user
 * wrote (in this message or an earlier one, never in the assistant's text) or
 * a vault derived from one, never one the model made up. The latest message
 * decides what is checked: its addresses are the candidates, and only when it
 * has none may the model look at an earlier one (a follow-up like "and its
 * balance now?").
 * The signal stops the session: every network call is cancelled, running rows
 * fail as "ran out of time", and no new call starts.
 */
export type UserTexts = {
  /** The newest user message. */
  latest: string;
  /** Earlier user messages (user text only), oldest first. */
  earlier?: readonly string[];
};

export function createOnboardingSession(
  texts: UserTexts,
  deps: OnboardingDeps,
  onStep: (step: OnboardStep) => void = () => {},
  signal: AbortSignal = new AbortController().signal,
) {
  const now = deps.now ?? Date.now;
  const candidates = extractCandidates(texts.latest);
  const allowed = new Set([...candidates, ...(texts.earlier ?? []).flatMap(extractCandidates)].map((c) => c.address));
  const own: ReadonlySet<string> = deps.threshWallets ?? new Set();
  const renamed: ChatRename[] = [];
  const rows = new Map<string, OnboardStep>();
  const runs = new Map<string, Promise<unknown>>();
  const inspections = new Map<string, AccountInspection>();
  /** Addresses a lookup was started for, whether or not it succeeded: a failed lookup must stay undecided, not become "not an address". */
  const attempted = new Set<string>();
  const key = (network: SolanaNetwork, address: string) => `${network}:${address}`;
  const proposals: CompileResult[] = [];
  let compiling = 0;
  /** Rules list_rules returned this turn, by id: the only ids draft_vote accepts. */
  const listedRules = new Map<string, ChatRule>();
  const votes: ChatVote[] = [];

  function emit(step: OnboardStep) {
    rows.set(step.id, step);
    onStep(step);
  }

  /** Runs once per id; emits running, then done or failed. */
  function track<T>(
    row: { id: string; tool: OnboardToolName; target?: string; by: By; dataSource?: OnboardStep["dataSource"] },
    run: () => Promise<T>,
    describe: (value: T) => string,
  ): Promise<T> {
    const existing = runs.get(row.id);
    if (existing) return existing as Promise<T>;
    if (signal.aborted) return Promise.reject(new OnboardingStoppedError());

    const startedAt = now();
    const base = { ...row, label: STEP_LABELS[row.tool] };
    emit({ ...base, status: "running" });
    // Raced against the signal: a dependency that ignores it still cannot hold the run.
    const promise = untilStopped(run(), signal).then(
      (value) => {
        emit({ ...base, status: "done", detail: describe(value), ms: now() - startedAt });
        return value;
      },
      (error: unknown) => {
        emit({ ...base, status: "failed", detail: describeFailure(row.tool, failureReason(error)), ms: now() - startedAt });
        throw error;
      },
    );
    runs.set(row.id, promise);
    return promise;
  }

  function extract(by: By): Promise<AddressCandidate[]> {
    return track({ id: "extract", tool: "extract_candidates", by }, async () => candidates, describeCandidates);
  }

  async function inspectOn(address: string, network: SolanaNetwork, by: By): Promise<AccountInspection> {
    const inspection = await track(
      { id: `inspect:${key(network, address)}`, tool: "inspect_solana_account", target: `${shortenAddress(address)} · ${network}`, by },
      () => inspectSolanaAccount(deps.rpc[network], network, address, signal),
      describeInspection,
    );
    inspections.set(key(network, address), inspection);
    return inspection;
  }

  /**
   * Inspects on the given network. On mainnet, an address with no account is
   * also checked on devnet (its own row), and the devnet account is returned
   * when there is one: treasuries can live on either network. If devnet
   * cannot be read, this throws: "nothing on either network" needs both
   * answers.
   */
  async function inspect(address: string, network: SolanaNetwork, by: By): Promise<AccountInspection | Refusal> {
    if (!allowed.has(address)) return { refused: "Only addresses the user wrote in the conversation can be inspected." };
    attempted.add(address);
    if (own.has(address)) return { refused: THRESH_WALLET_LINE };
    const first = await inspectOn(address, network, by);
    let found = first;
    if (network === "mainnet" && first.kind === "empty_account") {
      const devnet = await inspectOn(address, "devnet", by);
      if (devnet.kind !== "empty_account") found = devnet;
    }
    if (found.network === "devnet") await reportNoDevnetBalances(found, by);
    return found;
  }

  /**
   * A watchable devnet account gets its "no balances" row with the inspection,
   * so the model needs no get_holdings round trip for it (CoinGecko has no
   * devnet wallet data; nothing is called).
   */
  async function reportNoDevnetBalances(inspection: AccountInspection, by: By): Promise<void> {
    const target = inspection.kind === "wallet" ? inspection.address : inspection.multisig?.vaultAddress;
    if (target) await balancesOf(target, "devnet", by);
  }

  /**
   * Squads activity of a candidate. Waits for its inspection (the same run
   * when inspect_solana_account was called alongside), follows it to the
   * network the account is on, and runs only for a wallet: anything else is
   * a skip with no row and no network call.
   */
  async function activity(address: string, network: SolanaNetwork, by: By): Promise<SquadsActivity | Skip | Refusal> {
    const found = await inspect(address, network, by);
    if (isRefusal(found)) return found;
    if (found.kind !== "wallet") {
      return { skipped: `It is a ${found.kind}, not a wallet: Squads activity is only checked for wallets.` };
    }
    return track(
      { id: `activity:${key(found.network, address)}`, tool: "squads_activity", target: shortenAddress(address), by },
      () => squadsActivity(deps.rpc[found.network], found.network, address, { signal }),
      describeActivity,
    );
  }

  /** Wallets and multisig vaults found so far, with their network: the only addresses balances are read for. */
  function holdingsTargets(): Map<string, SolanaNetwork> {
    const targets = new Map<string, SolanaNetwork>();
    for (const inspection of inspections.values()) {
      if (inspection.kind === "wallet") targets.set(inspection.address, inspection.network);
      if (inspection.multisig) targets.set(inspection.multisig.vaultAddress, inspection.network);
    }
    return targets;
  }

  /**
   * Balances of a candidate (waits for its inspection: a wallet's own, a
   * Squads multisig's vault, nothing for other kinds), or of a wallet or
   * vault an inspection already found.
   */
  async function holdings(address: string, by: By): Promise<HoldingsSummary | Skip | Refusal> {
    if (allowed.has(address)) {
      const found = await inspect(address, "mainnet", by);
      if (isRefusal(found)) return found;
      const target = found.kind === "wallet" ? found.address : found.multisig?.vaultAddress;
      if (!target) return { skipped: `It is a ${found.kind}: balances are read only for a wallet or a Squads multisig's vault.` };
      return balancesOf(target, found.network, by);
    }
    const network = holdingsTargets().get(address);
    if (!network) return { refused: "Balances are read only for a wallet or a multisig vault that inspect_solana_account found." };
    return balancesOf(address, network, by);
  }

  function balancesOf(address: string, network: SolanaNetwork, by: By): Promise<HoldingsSummary | Skip> {
    const row = { id: `holdings:${key(network, address)}`, tool: "get_holdings" as const, target: shortenAddress(address), by };
    if (network !== "mainnet") {
      // CoinGecko has no devnet wallet data: say so instead of calling it.
      return track(row, async (): Promise<Skip> => ({ skipped: DEVNET_HOLDINGS_LINE }), () => DEVNET_HOLDINGS_LINE);
    }
    return track({ ...row, dataSource: "coingecko" }, () => deps.getHoldings(address, signal), describeHoldings);
  }

  /**
   * The deterministic checks: inspect candidates in text order (mainnet,
   * then devnet when mainnet has no account) until a watchable one turns up.
   * With details, also read Squads activity and balances for it. Reuses any
   * run the model already made; never throws.
   */
  async function runChecks({ details }: { details: boolean }): Promise<void> {
    // Nothing to check without an address in the latest message: a plain question needs no rows.
    if (signal.aborted || candidates.length === 0) return;
    const by: By = "checks";
    await extract(by);
    let primary: AccountInspection | null = null;
    for (const { address } of candidates) {
      const found = await settle(inspect(address, "mainnet", by));
      if (found && WATCHABLE.has(found.kind)) {
        primary = found;
        break;
      }
    }
    if (!details || !primary) return;
    if (primary.kind === "wallet") {
      await Promise.all([settle(activity(primary.address, primary.network, by)), settle(holdings(primary.address, by))]);
    } else if (primary.multisig) {
      await settle(holdings(primary.multisig.vaultAddress, by));
    }
  }

  /**
   * A rule the member wrote in this message, compiled by the model and
   * checked here (schema, numbers from the message). No row: the rule shows
   * as a card under the answer. Coins are checked against the holdings later.
   */
  async function compileRule(input: CompileRuleInput): Promise<CompileResult | Refusal> {
    // Counted before the token lookup, so parallel calls can't pass the cap together.
    if (compiling + proposals.length >= MAX_PROPOSALS) return { refused: `At most ${MAX_PROPOSALS} rules per message.` };
    compiling += 1;
    try {
      const swapTo = await untilStopped(resolveAction(input, deps.resolveToken), signal);
      const result = interpretCompile(input, { sourceText: texts.latest, heldCoins: null, swapTo });
      proposals.push(result);
      return result;
    } finally {
      compiling -= 1;
    }
  }

  /**
   * The rules of the watched treasury at an address the user wrote (its vault
   * or its multisig), each with its status now. Only these ids can get a vote.
   */
  async function listRules(address: string) {
    if (!deps.votes) return { refused: "Votes can't be drafted here." };
    if (!allowed.has(address)) return { refused: "Only addresses the user wrote in the conversation can be looked up." };
    const rules = await untilStopped(deps.votes.listRules(address), signal);
    for (const rule of rules) listedRules.set(rule.id, rule);
    if (rules.length === 0) return { skipped: "No watched treasury at this address has rules. Rules are added on the treasury's page." };
    return { rules: rules.map((r) => ({ id: r.id, text: r.text, status: r.status, now: r.now, network: r.treasury.network })) };
  }

  /**
   * Drafts a Squads vote (devnet or mainnet) for a rule list_rules returned, at most one
   * per message. Not cut short by the run's deadline: a vote that was sent
   * finishes and is stored, so asking again finds it open.
   */
  async function draftVote(ruleId: string) {
    const rule = listedRules.get(ruleId);
    if (!deps.votes || !rule) return { refused: "Only a rule id list_rules returned in this turn can get a vote." };
    if (votes.length > 0) return { refused: "One vote per message." };
    let outcome: DraftOutcome;
    try {
      outcome = await deps.votes.draft(rule.treasury, ruleId);
    } catch (error) {
      return { error: error instanceof DraftTransactionError ? `Drafting failed on ${rule.treasury.network}: ${error.message}` : "Drafting failed (network or database). Do not say a vote exists." };
    }
    if (outcome.status === "refused") return { status: "refused", reason: outcome.reason };
    votes.push(outcome);
    const { draft } = outcome;
    return {
      status: outcome.status,
      proposal: { number: draft.transactionIndex, status: draft.proposal?.status ?? "unknown", votes: `${draft.proposal?.approvals ?? "?"} of ${draft.threshold}` },
      network: draft.network,
      does: draft.swap ? `swap inside the vault: sell ${draft.swap.sell} for ~${draft.swap.receive}` : draft.action === "memo" ? "memo only: executing it moves nothing" : draft.transfer ? "stand-in SOL transfer out of the vault" : "see the proposal card",
      note: "The page shows the proposal card with its links: do not write links or addresses.",
    };
  }

  /**
   * Renames the treasuries watched at an address the user wrote (its vault or its multisig), to a name
   * the user gave. Only treasuries already watched: nothing is created. Refuses a name that is not
   * 1 to 60 characters, and an address the user did not write.
   */
  async function rename(address: string, name: string) {
    if (!deps.rename) return { refused: "Renaming isn't available here." };
    if (!allowed.has(address)) return { refused: "Only addresses the user wrote in the conversation can be renamed." };
    const label = parseLabel(name);
    if (label === null) return { refused: LABEL_RULE_TEXT };
    let outcome: RenameOutcome;
    try {
      outcome = await deps.rename(address, label);
    } catch (error) {
      return { error: error instanceof LabelInputError ? error.message : "Renaming failed (network or database). Do not say it was renamed." };
    }
    if (outcome.status === "not_watched") return { status: "not_watched", reason: "No treasury is watched at this address yet, so nothing was renamed. The user can rename it after they start watching it." };
    renamed.push({ label: outcome.label, networks: outcome.networks });
    return { status: "renamed", name: outcome.label, networks: outcome.networks };
  }

  /**
   * What the kind is decided for: the latest message's addresses; when it has
   * none, the addresses the model tried to look at this turn (an earlier
   * one), including lookups that failed.
   */
  function subjects(): AddressCandidate[] {
    if (candidates.length > 0) return candidates;
    return [...attempted].map((address) => ({ address, source: "text" as const }));
  }

  return {
    candidates,
    /** True when the user wrote any address in the conversation: the tools have something to work on. */
    hasAddresses: allowed.size > 0,
    extract,
    inspect,
    activity,
    holdings,
    runChecks,
    compileRule,
    listRules,
    draftVote,
    rename,
    /** Treasuries renamed this turn: the page refreshes its sidebar and header. */
    renamed: (): ChatRename[] => [...renamed],
    /** True once list_rules returned rules this turn: draft_vote has ids to work with. */
    hasListedRules: () => listedRules.size > 0,
    /** The rename tool exists only when the server wired it. */
    canRename: deps.rename !== undefined,
    /** The vote tools exist only when the server wired them. */
    canDraftVotes: deps.votes !== undefined,
    /** Votes drafted (or found open) this turn. */
    votes: (): ChatVote[] => [...votes],
    /** The rules compiled from this message, in the order the model sent them. */
    proposals: (): CompileResult[] => [...proposals],
    classify: (): Classification | null => classifyOnboarding({ candidates: subjects(), inspections: [...inspections.values()], own }),
    undecidedReason: (): UndecidedReason => undecidedReason({ candidates: subjects(), inspections: [...inspections.values()], own }),
    steps: (): OnboardStep[] => [...rows.values()],
  };
}

export type OnboardingSession = ReturnType<typeof createOnboardingSession>;

/** A failed or refused run counts as "no evidence" for the checks. */
async function settle<T>(promise: Promise<T | Refusal>): Promise<T | null> {
  try {
    const value = await promise;
    return isRefusal(value) ? null : value;
  } catch {
    return null;
  }
}

function failureReason(error: unknown): FailureReason {
  if (error instanceof OnboardingStoppedError) return "timed_out";
  if (error instanceof SolanaRpcRateLimitError || error instanceof CoinGeckoRateLimitError) return "rate_limited";
  return "failed";
}

/** Settles with the promise, or rejects with OnboardingStoppedError as soon as the signal aborts. */
function untilStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new OnboardingStoppedError());
    signal.addEventListener("abort", stop, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error);
      },
    );
  });
}

export function isRefusal(value: unknown): value is Refusal {
  return typeof value === "object" && value !== null && "refused" in value;
}
