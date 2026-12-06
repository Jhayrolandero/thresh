import { hasLevelTerm, interpretCompile, resolveAction, type CompileContext, type CompileResult, type CompileRuleInput } from "@/features/rules/application/compile-rule";
import { snapshotHoldings } from "@/features/rules/application/rule-snapshot";
import { needsHistory } from "@/features/rules/domain/check";
import { coinPricesFrom, type CoinPrices } from "@/features/rules/domain/price-level";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";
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
import type { GroupScope } from "./onboarding-prompt";
import { DraftTransactionError } from "@/features/vote-drafts/data/draft-errors";
import { EditRefusedError } from "@/features/auth/domain/edit-rights";
import type { MemberSquadSearch } from "@/features/treasury/data/solana/member-squads";
import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { squadRole } from "@/features/treasury/domain/squad-role";
import { isSuggestion, type ChatRule, type DraftOutcome } from "@/features/vote-drafts/domain/vote-draft";
import { suggestionSwapLine } from "@/features/vote-drafts/domain/vote-suggestion";

import { createMarketReads, type MarketClient } from "./market-reads";
import { createTreasuryReads, type TreasuryReadDeps, type TreasuryTarget } from "./treasury-reads";
import type { OnboardRules } from "@/features/rules/application/onboarding-rules";
import { fetchTransferWindow } from "@/features/treasury/data/coingecko/transfer-window";
import { MAX_TRANSFER_WINDOW_SECONDS, type CoinGeckoClient } from "@/features/treasury/data/coingecko/coingecko-client";
import { DASHBOARD_LIMITS } from "@/features/treasury/application/treasury-sources";

import { classifyOnboarding, undecidedReason, type Classification, type UndecidedReason } from "../domain/classify-onboarding";
import type { ChatSquad, SquadsOutcome } from "../domain/member-squads";
import type { OnboardStep, OnboardToolName } from "../domain/onboarding";
import { DEVNET_HOLDINGS_LINE, DEVNET_TRANSFERS_LINE, THRESH_WALLET_LINE } from "../domain/onboarding-copy";
import { summarizeTransfers } from "../domain/transfer-summary";
import { CHANGE_REFUSALS } from "../domain/change-refusals";
import { MAX_CHOICE_RULES, MAX_PROPOSED_ACTIONS, changeAction, type ProposedAction, type RuleChange, type RuleChoice, type RuleChoiceAction } from "../domain/proposed-action";
import {
  STEP_LABELS,
  type FailureReason,
  describeActivity,
  describeCandidates,
  describeFailure,
  describeHoldings,
  describeCompile,
  describeInspection,
  describeMemberSquads,
  describeRuleStatus,
  describeSuggestions,
  describeTransfers,
  describeRuleTarget,
  describeRules,
  describeVote,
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

/** "Find my Squads" (find_my_squads): the search on chain, and which of the vaults are watched already. */
export type SquadsChatDeps = {
  search(network: SolanaNetwork, wallet: string, signal: AbortSignal): Promise<MemberSquadSearch>;
  watched(vaults: { address: string; network: SolanaNetwork }[]): Promise<{ address: string; network: SolanaNetwork; label: string | null }[]>;
};

/** The search runs past the model's deadline (the public RPC is slow: ~25-30 s seen 2026-12-04), up to this. */
export const SQUADS_SEARCH_TIMEOUT_MS = 60_000;

export type OnboardingDeps = {
  rpc: Record<SolanaNetwork, SolanaRpc>;
  /** Thresh's own wallet addresses (public halves only): never a treasury, never inspected. */
  threshWallets?: ReadonlySet<string>;
  /** Without it the chat has no rename tool. */
  rename?: RenameChatDep;
  /** Without it the chat has no vote tools. */
  votes?: VoteChatDeps;
  /** The refusal for a vote on this network when this server has no proposer key for it, else null. Checked before a group's vote is proposed or offered. */
  voteRefusal?: (network: SolanaNetwork) => string | null;
  /** CoinGecko balances for a mainnet wallet. Only called for mainnet. The signal cancels the request. */
  getHoldings: (address: string, signal: AbortSignal) => Promise<HoldingsSummary>;
  /** Resolves the token a rule's swap action names (CoinGecko); without it such a rule is refused with the reason. */
  resolveToken?: TokenResolver;
  /** The logged-in wallet (from the session cookie, never from a message): find_my_squads reads it. */
  wallet?: string | null;
  /** Without it the chat has no find_my_squads tool. */
  squads?: SquadsChatDeps;
  /** CoinGecko reads for the market, news and transfers tools (read-only). Without it the chat has none of them. */
  coingecko?: MarketClient & Pick<CoinGeckoClient, "getWalletTransfers">;
  /** The rules of the watched treasury at an address, checked now, for rule_status (read-only). Without it the chat has no rule_status tool. */
  rules?: (address: string) => Promise<ChatRule[]>;
  /**
   * Rule ideas fitted to a treasury's holdings, from the same pipeline the onboarding cards use. Without it the chat has no suggest_rules tool.
   * It only reads: in a proposing group each idea becomes an add-rule proposal, otherwise they are text only.
   */
  suggestRules?: (target: TreasuryTarget) => Promise<OnboardRules>;
  /**
   * The treasury as the watch tick reads it now, from the builder that guards Save and turning a rule on. The side chat
   * on a treasury's page compiles a price-level rule against it, so a rule Save would refuse is refused here instead of
   * shown as a card. Without it that chat takes the direction of "reaches $X" from holdingsSnapshot and leaves the refusal to Save.
   */
  ruleSnapshot?: (target: TreasuryTarget, options: { needsHistory: boolean }) => Promise<RuleSnapshot>;
  now?: () => number;
} & TreasuryReadDeps;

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

/** What the model is told when a group chat's tool recorded a proposal instead of changing anything. */
const PROPOSED_NOTE = "Proposed only: nothing has changed. An admin confirms it with a Save button the group sees. Do not say it was saved or done.";

const WATCHABLE = new Set(["wallet", "squads_multisig"]);
/** Rules compiled from one message; more is a runaway model. */
const MAX_PROPOSALS = 4;
/** Rule ideas suggest_rules offers (and proposes) per call. */
const MAX_SUGGESTED_RULES = 3;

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
  /**
   * The words a compiled rule's numbers must come from, when they are not the
   * message the candidates are read from (a group chat: its addresses are never read).
   */
  groundedIn?: string;
  /** Earlier user messages (user text only), oldest first. */
  earlier?: readonly string[];
};

export function createOnboardingSession(
  texts: UserTexts,
  deps: OnboardingDeps,
  onStep: (step: OnboardStep) => void = () => {},
  signal: AbortSignal = new AbortController().signal,
  /**
   * Set for a group chat where members may ask for changes: the tools that
   * change things (add a rule, pause, resume, delete, rename, draft a vote)
   * only record a proposal for this treasury; the caller runs it after an admin confirms.
   */
  proposing?: GroupScope,
  options: {
    /** The caller going away: also stops a Squads search, which outlives the run's own deadline. */
    callerSignal?: AbortSignal;
    squadsTimeoutMs?: number;
    /**
     * The network a Squad card was picked on: the latest message's addresses are checked on this
     * network only (no fallback to the other), so a Squad on both networks stays the picked one.
     */
    network?: SolanaNetwork;
    /** A group chat's treasury: rule_status reads only its rules, and market answers are labelled when it is on devnet. */
    scope?: GroupScope;
    /**
     * The treasury the chat sits on (the side chat on a treasury page): its address counts as one the
     * user wrote and is read on its page's network only. The page chose it, not a message, so a
     * message can't change it; the latest message's own addresses still decide what a turn checks.
     */
    focus?: { address: string; network: SolanaNetwork };
  } = {},
) {
  const now = deps.now ?? Date.now;
  let squadsRun: Promise<SquadsOutcome> | null = null;
  const candidates = extractCandidates(texts.latest);
  const focus = options.focus;
  /** The network a Squad card was picked on: only the latest message's addresses can be pinned by it. */
  const pinnedNetwork = candidates.length > 0 ? options.network : undefined;
  const allowed = new Set([...candidates, ...(texts.earlier ?? []).flatMap(extractCandidates)].map((c) => c.address));
  if (focus) allowed.add(focus.address);
  /**
   * The network an address is read on alone (no fallback to the other), or undefined when mainnet-then-devnet applies.
   * A card's network wins for the latest message's addresses; otherwise the page's own address stays on the page's
   * network, whether the model looks it up or the user pastes it.
   */
  const pinFor = (address: string): SolanaNetwork | undefined => {
    // A group's own treasury is on the network we store for it: never the same address on the other one.
    if (options.scope?.address === address) return options.scope.network;
    if (pinnedNetwork !== undefined && candidates.some((c) => c.address === address)) return pinnedNetwork;
    return focus?.address === address ? focus.network : undefined;
  };
  /** The pins of the addresses the kind is decided for, one per address: a pinned address and an unpinned one in the same message each keep their own rule. */
  const decidedPins = (): Map<string, SolanaNetwork> => {
    const pins = new Map<string, SolanaNetwork>();
    for (const { address } of subjects()) {
      const pin = pinFor(address);
      if (pin !== undefined) pins.set(address, pin);
    }
    return pins;
  };
  const own: ReadonlySet<string> = deps.threshWallets ?? new Set();
  const renamed: ChatRename[] = [];
  const rows = new Map<string, OnboardStep>();
  const runs = new Map<string, Promise<unknown>>();
  const inspections = new Map<string, AccountInspection>();
  /** Wallets this turn's Squads activity showed to be a vault, with their multisig: a claim the server checks again before saving. */
  const vaultLinks = new Map<string, string>();
  /** Addresses a lookup was started for, whether or not it succeeded: a failed lookup must stay undecided, not become "not an address". */
  const attempted = new Set<string>();
  const key = (network: SolanaNetwork, address: string) => `${network}:${address}`;
  const proposals: CompileResult[] = [];
  let compiling = 0;
  /** compile_rule rows are one per call: their ids count the calls. */
  let compileCalls = 0;
  /** Rules list_rules returned this turn, by id: the only ids draft_vote accepts. */
  const listedRules = new Map<string, ChatRule>();
  const votes: ChatVote[] = [];
  /** Suggestions made this message (Level 1): they count toward one vote per message, with no proposal card. */
  let suggested = 0;
  /** Changes proposed this turn (group chat), in the order the model sent them. */
  const actions: ProposedAction[] = [];
  /** Which tool read the rules this turn: list_rules is the change flow's, so once it ran, the member's ask is not left unanswered (see mayLeaveUnchanged). */
  let rulesReadBy: "list_rules" | "rule_status" | null = null;
  /** The rules offered as buttons this turn (group chat): more than one fit what the member asked for. */
  let offered: RuleChoice | undefined;
  /** Calls to a tool that asks for a change (group chat), whether or not a proposal came of it: the caller still gates them on admin. */
  let changeAttempts = 0;
  const attemptChange = () => {
    if (proposing) changeAttempts += 1;
  };

  /** A group's rules, names and votes are for its own treasury only: any other address may be looked up read-only, never changed. */
  const notThisGroups = (address: string) => options.scope !== undefined && address !== options.scope.address;
  const THIS_GROUP_ONLY = { refused: "Only this group's treasury has rules, votes and a name Thresh can read or propose changes for." };

  /** Records a proposal unless the cap is reached or the same one is already recorded. */
  function propose(action: ProposedAction): { ok: true } | Refusal {
    if (actions.length >= MAX_PROPOSED_ACTIONS) return { refused: CHANGE_REFUSALS.tooManyChanges };
    const same = actions.some((a) => JSON.stringify(a) === JSON.stringify(action));
    if (same) return { refused: CHANGE_REFUSALS.alreadyProposed };
    if (action.kind === "rename" && actions.some((a) => a.kind === "rename")) return { refused: CHANGE_REFUSALS.oneRenamePerMessage };
    if (action.kind === "draft_vote" && actions.some((a) => a.kind === "draft_vote")) return { refused: CHANGE_REFUSALS.oneVotePerMessage };
    actions.push(action);
    return { ok: true };
  }

  function emit(step: OnboardStep) {
    rows.set(step.id, step);
    onStep(step);
  }

  /** Runs once per id; emits running, then done or failed. `stopOn` cuts it short (the run's signal by default). */
  function track<T>(
    row: { id: string; tool: OnboardToolName; target?: string; by: By; dataSource?: OnboardStep["dataSource"] },
    run: () => Promise<T>,
    describe: (value: T) => string,
    stopOn: AbortSignal = signal,
  ): Promise<T> {
    const existing = runs.get(row.id);
    if (existing) return existing as Promise<T>;
    if (stopOn.aborted) return Promise.reject(new OnboardingStoppedError());

    const startedAt = now();
    const base = { ...row, label: STEP_LABELS[row.tool] };
    emit({ ...base, status: "running" });
    // Raced against the signal: a dependency that ignores it still cannot hold the run.
    const promise = untilStopped(run(), stopOn).then(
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
    const pin = pinFor(address);
    const first = await inspectOn(address, pin ?? network, by);
    let found = first;
    if (pin === undefined && network === "mainnet" && first.kind === "empty_account") {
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
    const result = await track(
      { id: `activity:${key(found.network, address)}`, tool: "squads_activity", target: shortenAddress(address), by },
      () => squadsActivity(deps.rpc[found.network], found.network, address, { signal }),
      describeActivity,
    );
    if (result.vaultOf) vaultLinks.set(address, result.vaultOf.multisig);
    return result;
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
   * What a rule with a price level is compiled against (nothing is read for any other rule). The side chat on a treasury's
   * page: the full rule snapshot from the builder that guards Save, so the direction of "reaches $X" and the refusal of a
   * rule that is already broken are decided as Save decides them (a failed read is null: refused, as Save refuses it). A
   * group chat: only its treasury's coin prices, for the direction; its proposals are held to the full snapshot before the
   * group sees them (ask-thresh). No treasury in scope: nothing, and the rule card is checked on the holdings later.
   */
  async function levelContext(input: CompileRuleInput): Promise<Pick<CompileContext, "snapshot" | "prices">> {
    if (!hasLevelTerm(input)) return {};
    const terms = input.terms ?? [];
    const page = proposing || options.scope ? undefined : focus;
    if (page && deps.ruleSnapshot) {
      const target = { address: page.address, network: page.network };
      return { snapshot: await deps.ruleSnapshot(target, { needsHistory: needsHistory({ terms }) }).catch(() => null) };
    }
    return { prices: await levelPrices(proposing ?? options.scope ?? focus) };
  }

  /** The coin prices of a treasury, to pick the direction of "reaches $X". undefined: no treasury (or no reader); null: the read failed. */
  async function levelPrices(target: TreasuryTarget | undefined): Promise<CoinPrices | null | undefined> {
    if (!target || !deps.holdingsSnapshot) return undefined;
    try {
      return coinPricesFrom(snapshotHoldings(await deps.holdingsSnapshot(target, signal), target.network));
    } catch {
      return null;
    }
  }

  /**
   * A rule the member wrote in this message, compiled by the model and
   * checked here (schema, numbers from the message). No row: the rule shows
   * as a card under the answer. Coins are checked against the holdings later.
   */
  async function compileRule(input: CompileRuleInput): Promise<CompileResult | Refusal> {
    attemptChange();
    // Counted before the token lookup, so parallel calls can't pass the cap together.
    if (compiling + proposals.length >= MAX_PROPOSALS) return { refused: `At most ${MAX_PROPOSALS} rules per message.` };
    compiling += 1;
    try {
      // One row per call (a message may hold several rules): the rule's words, then what became of them.
      const result = await track(
        { id: `compile_rule:${compileCalls++}`, tool: "compile_rule", target: describeRuleTarget(input.text), by: "agent" },
        async () => {
          const swapTo = await resolveAction(input, deps.resolveToken);
          return interpretCompile(input, { sourceText: texts.groundedIn ?? texts.latest, chooseNumbers: true, heldCoins: null, swapTo, ...(await levelContext(input)) });
        },
        (compiled) => describeCompile(compiled.status),
      );
      proposals.push(result);
      if (proposing && result.status === "compiled") {
        const recorded = propose({ kind: "add_rule", text: result.text, check: result.check, preview: result.preview, note: result.note });
        if (isRefusal(recorded)) return recorded;
      }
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
    if (notThisGroups(address)) return THIS_GROUP_ONLY;
    const votesDep = deps.votes;
    const rules = await track(
      { id: `list_rules:${address}`, tool: "list_rules", target: shortenAddress(address), by: "agent" },
      async () => {
        const listed = await votesDep.listRules(address);
        // A group's rules are those of its own treasury, not of the same address on the other network.
        const own = proposing
          ? listed.filter((r) => r.treasury.address === proposing.address && r.treasury.network === proposing.network)
          : focus?.address === address
            ? listed.filter((r) => r.treasury.network === focus.network)
            : listed;
        for (const rule of own) listedRules.set(rule.id, rule);
        rulesReadBy = "list_rules";
        return own;
      },
      describeRules,
    );
    if (rules.length === 0) return { skipped: "No watched treasury at this address has rules. Rules are added on the treasury's page." };
    return { rules: rules.map((r) => ({ id: r.id, text: r.text, status: r.status, now: r.now, network: r.treasury.network })) };
  }

  /**
   * Drafts a Squads vote (devnet or mainnet) for a rule list_rules returned, at most one
   * per message. Not cut short by the run's deadline: a vote that was sent
   * finishes and is stored, so asking again finds it open.
   */
  async function draftVote(ruleId: string) {
    attemptChange();
    const rule = listedRules.get(ruleId);
    if (!deps.votes || !rule) return { refused: CHANGE_REFUSALS.voteNeedsListedRule };
    if (proposing) return proposeVote(rule);
    if (votes.length + suggested > 0) return { refused: CHANGE_REFUSALS.oneVotePerMessage };
    let outcome: DraftOutcome;
    const votesDep = deps.votes;
    try {
      // Not cut short by the run's deadline (see above), so its row has a signal of its own.
      outcome = await track(
        { id: `draft_vote:${ruleId}`, tool: "draft_vote", target: describeRuleTarget(rule.text), by: "agent" },
        () => votesDep.draft(rule.treasury, ruleId),
        describeVote,
        new AbortController().signal,
      );
    } catch (error) {
      if (error instanceof EditRefusedError) return { status: "refused", reason: error.message };
      return { error: error instanceof DraftTransactionError ? `Drafting failed on ${rule.treasury.network}: ${error.message}` : "Drafting failed (network or database). Do not say a vote exists." };
    }
    if (outcome.status === "refused") return { status: "refused", reason: outcome.reason };
    if (isSuggestion(outcome)) {
      suggested += 1;
      const { suggestion } = outcome;
      return {
        status: outcome.status === "already_open" ? "already_suggested" : "suggested",
        network: suggestion.network,
        suggests: suggestionSwapLine(suggestion),
        note: "Nothing is on chain: Thresh can't create this vote on this Squads itself, so it suggests it. A member with Propose permission creates it from the suggestion card on the treasury's Rules tab with their own wallet (they pay a small deposit and the fee). Say \"Thresh suggests\", never that Thresh drafted a vote. Do not write links or addresses.",
      };
    }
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
    attemptChange();
    const renameDep = deps.rename;
    if (!renameDep && !proposing) return { refused: "Renaming isn't available here." };
    if (!allowed.has(address)) return { refused: "Only addresses the user wrote in the conversation can be renamed." };
    if (notThisGroups(address)) return THIS_GROUP_ONLY;
    const label = parseLabel(name);
    if (label === null) return { refused: LABEL_RULE_TEXT };
    if (proposing) {
      const recorded = propose({ kind: "rename", label });
      return isRefusal(recorded) ? recorded : { status: "proposed", name: label, note: PROPOSED_NOTE };
    }
    if (!renameDep) return { refused: "Renaming isn't available here." };
    let outcome: RenameOutcome;
    try {
      outcome = await renameDep(address, label);
    } catch (error) {
      if (error instanceof EditRefusedError) return { refused: error.message };
      return { error: error instanceof LabelInputError ? error.message : "Renaming failed (network or database). Do not say it was renamed." };
    }
    if (outcome.status === "not_watched") return { status: "not_watched", reason: "No treasury is watched at this address yet, so nothing was renamed. The user can rename it after they start watching it." };
    renamed.push({ label: outcome.label, networks: outcome.networks });
    return { status: "renamed", name: outcome.label, networks: outcome.networks };
  }

  /** Group chat: a vote is only proposed (the rule must be broken now); an admin's Save drafts it. */
  function proposeVote(rule: ChatRule) {
    const noKey = deps.voteRefusal?.(rule.treasury.network);
    if (noKey) return { refused: noKey };
    if (rule.status !== "broken") return { refused: CHANGE_REFUSALS.notBroken };
    const recorded = propose({ kind: "draft_vote", ruleId: rule.id, ruleText: rule.text, network: rule.treasury.network });
    return isRefusal(recorded) ? recorded : { status: "proposed", note: PROPOSED_NOTE };
  }

  /** Group chat: pause, resume or delete a rule list_rules returned in this turn. Only proposes. */
  async function changeRule(ruleId: string, change: RuleChange) {
    attemptChange();
    const rule = listedRules.get(ruleId);
    if (!proposing || !rule) return { refused: CHANGE_REFUSALS.changeNeedsListedRule };
    const recorded = propose(changeAction(change, rule));
    return isRefusal(recorded) ? recorded : { status: "proposed", note: PROPOSED_NOTE };
  }

  /**
   * Group chat: more than one rule fits what the member asked for (a vote, or a pause, resume or delete). The
   * group is shown one button per rule instead of the model asking in text; each tap makes the same proposal
   * the model would have recorded for that rule. The candidates are rules list_rules or rule_status returned
   * this turn; a vote is only offered for broken ones. One left: that is just the proposal, recorded now.
   */
  async function chooseRule(ruleIds: readonly string[], action: RuleChoiceAction) {
    attemptChange();
    if (!proposing || !deps.votes) return { refused: CHANGE_REFUSALS.choiceUnavailable };
    if (offered) return { refused: CHANGE_REFUSALS.oneChoicePerMessage };
    const ids = [...new Set(ruleIds)];
    const listed = ids.flatMap((id) => listedRules.get(id) ?? []);
    if (listed.length !== ids.length) return { refused: CHANGE_REFUSALS.choiceNeedsListedRules };
    const fits = action === "vote" ? listed.filter((r) => r.status === "broken") : listed;
    if (action === "vote") {
      const noKey = fits.map((r) => deps.voteRefusal?.(r.treasury.network)).find((refusal) => refusal);
      if (noKey) return { refused: noKey };
    }
    if (fits.length === 0) return { refused: CHANGE_REFUSALS.noneBroken };
    if (fits.length > MAX_CHOICE_RULES) return { refused: CHANGE_REFUSALS.tooManyToChoose };
    if (fits.length === 1) return action === "vote" ? proposeVote(fits[0]) : changeRule(fits[0].id, action);
    offered = { action, network: fits[0].treasury.network, rules: fits.map((r) => ({ id: r.id, text: r.text, reading: r.now })) };
    return {
      status: "offered",
      rules: offered.rules.length,
      note: `The group now sees a button for each rule${action === "vote" ? " and one that drafts them all" : ""}: nothing has changed yet. Write at most one short line, and do not say you will draft, pause, resume or delete anything for each or for both: only a tap does.`,
    };
  }

  /**
   * find_my_squads: starts the search for the logged-in wallet's Squads (once per turn) and returns
   * at once; the run waits for it after the model is done (squadsOutcome), on its own deadline, since
   * the public RPC can take longer than the model's. Nobody logged in: nothing is read.
   */
  function findMySquads(by: By) {
    if (!deps.squads) return { refused: "Finding your Squads isn't available here." };
    const wallet = deps.wallet ?? null;
    squadsRun ??= wallet ? searchSquads(deps.squads, wallet, by) : Promise.resolve<SquadsOutcome>({ status: "login_required" });
    return wallet
      ? { status: "searching", note: "The page shows the Squads as cards to pick from when the search ends. Write nothing more." }
      : { status: "login_required", note: "Nobody is logged in: the page shows a Connect wallet button. Write nothing more." };
  }

  async function searchSquads(squads: SquadsChatDeps, wallet: string, by: By): Promise<SquadsOutcome> {
    const stop = AbortSignal.any([
      AbortSignal.timeout(options.squadsTimeoutMs ?? SQUADS_SEARCH_TIMEOUT_MS),
      ...(options.callerSignal ? [options.callerSignal] : []),
    ]);
    // Kept as each network answers: when the deadline cuts the other one short, what this one found stays.
    const answered = new Map<SolanaNetwork, MemberSquadSearch>();
    const summarize = () => {
      const results = SOLANA_NETWORKS.flatMap((network) => answered.get(network) ?? []);
      return { squads: results.flatMap((r) => r.squads), complete: results.length === SOLANA_NETWORKS.length && results.every((r) => r.complete) };
    };
    let found: ReturnType<typeof summarize>;
    try {
      found = await track(
        { id: "squads:wallet", tool: "find_my_squads", target: shortenAddress(wallet), by },
        async () => {
          await Promise.all(
            SOLANA_NETWORKS.map((network) =>
              squads.search(network, wallet, stop).then(
                (result) => void answered.set(network, result),
                () => {},
              ),
            ),
          );
          return summarize();
        },
        (r) => describeMemberSquads(r.squads.length, r.complete),
        stop,
      );
    } catch {
      // The deadline (or the caller leaving) cut the search short. The caller going away returns nothing; a deadline keeps what was found.
      found = options.callerSignal?.aborted ? { squads: [], complete: false } : { ...summarize(), complete: false };
    }
    if (found.squads.length === 0) return { status: "found", wallet, complete: found.complete, squads: [] };

    const cards = found.squads.map((s) => ({ ...s, vault: deriveSquadsVault(s.multisig) }));
    const [watched, holdings] = await Promise.all([
      squads.watched(cards.map((c) => ({ address: c.vault, network: c.network }))).catch(() => []),
      vaultHoldings(cards, by, stop),
    ]);
    const squadsFound: ChatSquad[] = cards.map((c) => {
      const row = watched.find((w) => w.address === c.vault && w.network === c.network);
      return {
        multisig: c.multisig,
        vault: c.vault,
        network: c.network,
        threshold: c.threshold,
        voters: c.voterCount,
        role: squadRole(c.permissions),
        label: row?.label ?? null,
        watched: row !== undefined,
        holdings: holdings.get(`${c.network}:${c.vault}`) ?? { status: "failed" },
      };
    });
    return { status: "found", wallet, complete: found.complete, squads: squadsFound };
  }

  /** Value and coin count of each mainnet vault (CoinGecko), one row for all of them; devnet vaults have no CoinGecko data. */
  async function vaultHoldings(cards: { vault: string; network: SolanaNetwork }[], by: By, stop: AbortSignal): Promise<Map<string, ChatSquad["holdings"]>> {
    const result = new Map<string, ChatSquad["holdings"]>();
    for (const c of cards) if (c.network !== "mainnet") result.set(`${c.network}:${c.vault}`, { status: "devnet" });
    const mainnet = cards.filter((c) => c.network === "mainnet");
    const plural = (n: number) => `${n} ${n === 1 ? "vault" : "vaults"}`;
    if (mainnet.length === 0) {
      await track({ id: "squads:balances", tool: "get_holdings", target: plural(cards.length), by }, async () => null, () => DEVNET_HOLDINGS_LINE, stop).catch(() => {});
      return result;
    }
    await track(
      { id: "squads:balances", tool: "get_holdings", target: plural(cards.length), by, dataSource: "coingecko" },
      () =>
        Promise.all(
          mainnet.map(async (c) => {
            try {
              const summary = await deps.getHoldings(c.vault, stop);
              result.set(`mainnet:${c.vault}`, { status: "ok", valueUsd: summary.totalValueUsd, coinCount: summary.holdingCount });
            } catch {
              result.set(`mainnet:${c.vault}`, { status: "failed" });
            }
          }),
        ),
      () => "priced by CoinGecko",
      stop,
    ).catch(() => {});
    return result;
  }

  /**
   * Whether the treasury these answers are about is on devnet: a group's own network, or in a web chat any account
   * inspected this turn (waiting for inspections started alongside), so market results carry the devnet label there too.
   */
  async function onDevnet(): Promise<boolean> {
    if (options.scope) return options.scope.network === "devnet";
    await Promise.allSettled([...runs].filter(([id]) => id.startsWith("inspect:")).map(([, run]) => run));
    return [...inspections.values()].some((i) => i.network === "devnet");
  }

  const market = deps.coingecko ? createMarketReads({ cg: deps.coingecko, track, now, devnet: onDevnet }) : null;
  const unavailable = { refused: "Market data isn't available here." };

  /** Where a treasury's money sits: a wallet itself, or a Squads multisig's vault. */
  const treasuryTarget = (found: AccountInspection) => (found.kind === "wallet" ? found.address : found.multisig?.vaultAddress);

  /**
   * Token transfers in and out of a candidate over the last 30 days (waits for its inspection, like
   * balances). Mainnet only: devnet has no CoinGecko transfer data, and says so.
   */
  async function transfers(address: string, by: By) {
    const cg = deps.coingecko;
    if (!cg) return unavailable;
    const found = await inspect(address, "mainnet", by);
    if (isRefusal(found)) return found;
    const target = treasuryTarget(found);
    if (!target) return { skipped: `It is a ${found.kind}: transfers are read only for a wallet or a Squads multisig's vault.` };
    const row = { id: `transfers:${key(found.network, target)}`, tool: "treasury_transfers" as const, target: shortenAddress(target), by };
    if (found.network !== "mainnet") return track(row, async (): Promise<Skip> => ({ skipped: DEVNET_TRANSFERS_LINE }), () => DEVNET_TRANSFERS_LINE);
    const to = Math.floor(now() / 1000);
    const window = await track(
      { ...row, dataSource: "coingecko" },
      () => fetchTransferWindow(cg, target, { from: to - MAX_TRANSFER_WINDOW_SECONDS, to, maxPages: DASHBOARD_LIMITS.transferPages }),
      (w) => describeTransfers(w.transfers.length, w.truncated),
    );
    return summarizeTransfers(window.transfers, window);
  }

  /**
   * Whether each rule of the watched treasury at an address holds now, from the same evaluation the
   * dashboard shows. Read-only: unlike list_rules it opens no vote or change (no ids are kept).
   */
  async function ruleStatus(address: string, by: By) {
    if (!deps.rules) return { refused: "Rule status isn't available here." };
    if (!allowed.has(address)) return { refused: "Only addresses the user wrote in the conversation can be looked up." };
    if (notThisGroups(address)) return THIS_GROUP_ONLY;
    const read = deps.rules;
    const listed = await track(
      { id: `rules:${address}`, tool: "rule_status", target: shortenAddress(address), by, dataSource: "coingecko" },
      async () => {
        const all = await read(address);
        // A group's rules are those of its own treasury, not of the same address on the other network.
        const scope = options.scope;
        return scope ? all.filter((r) => r.treasury.address === scope.address && r.treasury.network === scope.network) : all;
      },
      (rules) => describeRuleStatus(rules.length, rules.filter((r) => r.status === "broken").length),
    );
    if (listed.length === 0) return { skipped: "No watched treasury at this address has rules. Rules are added on the treasury's page." };
    // A proposing group may go on to draft a vote or change a rule in the same message ("what's broken? draft fixes"):
    // the ids are handed out and kept, as list_rules does. Elsewhere this stays a read that opens nothing.
    if (proposing) for (const rule of listed) listedRules.set(rule.id, rule);
    rulesReadBy ??= "rule_status";
    return {
      rules: listed.map((r) => ({ ...(proposing ? { id: r.id } : {}), text: r.text, status: r.status, now: r.now, network: r.treasury.network })),
      broken: listed.filter((r) => r.status === "broken").length,
      note: proposing
        ? "Status is as of this call. Say which rules hold and which are broken, using only these. If the member asked for fixes, call draft_vote once for the broken rule they mean (ids are in this result); if several broken rules fit and they did not say which, call choose_rule with action \"vote\" and their ids instead. Both only record a proposal or offer buttons."
        : "Status is as of this call. Say which rules hold and which are broken, using only these.",
    };
  }

  /** The treasury the member's address means, for the reads of one treasury; no row of its own in a group. */
  async function readTarget(address: string, by: By): Promise<TreasuryTarget | Refusal | Skip> {
    if (!allowed.has(address)) return { refused: "Only addresses the user wrote in the conversation can be looked up." };
    // A group's treasury is its own address and network from our database: nothing to inspect or guess.
    const scope = options.scope;
    if (scope) return address === scope.address ? { address: scope.address, network: scope.network } : { refused: "Only this group's treasury can be looked up." };
    const found = await inspect(address, "mainnet", by);
    if (isRefusal(found)) return found;
    const target = treasuryTarget(found);
    if (!target) return { skipped: `It is a ${found.kind}: this is read only for a wallet or a Squads multisig's vault.` };
    return { address: target, network: found.network };
  }

  const reads = createTreasuryReads({ deps, track, now, signal });

  /** Runs a read of one treasury: the target first (refused, skipped or found), then the read. */
  async function readTreasury<T>(address: string, by: By, read: (target: TreasuryTarget) => Promise<T>): Promise<T | Refusal | Skip> {
    const target = await readTarget(address, by);
    return "address" in target ? read(target) : target;
  }

  /**
   * Rule ideas for the treasury, from the starter-rule pipeline the onboarding cards use (never from the member's
   * words). In a proposing group each usable idea is recorded as an add-rule proposal, like compile_rule's;
   * anywhere else they are text only and nothing is saved.
   */
  async function suggestRules(address: string, by: By) {
    attemptChange();
    const suggest = deps.suggestRules;
    if (!suggest) return { refused: "Rule ideas aren't available here." };
    return readTreasury(address, by, async (target) => {
      const ideas = await track(
        { id: `suggest:${key(target.network, target.address)}`, tool: "suggest_rules", target: shortenAddress(target.address), by, dataSource: "coingecko" },
        async () => {
          const found = await suggest(target);
          if (found.status === "unavailable") return { unavailable: found.reason };
          return { cards: found.cards.flatMap((c) => (c.check === null || c.preview === null ? [] : [{ text: c.text, check: c.check, preview: c.preview, note: c.note, now: c.result?.now ?? null, status: c.result?.status ?? "unknown" }])).slice(0, MAX_SUGGESTED_RULES) };
        },
        (r) => describeSuggestions(r.cards?.length ?? 0),
      );
      if (ideas.cards === undefined) return { status: "unavailable", reason: ideas.unavailable, note: "Say Thresh could not come up with rules just now. Do not make any up." };
      if (ideas.cards.length === 0) return { status: "none", note: "No new rule idea fits this treasury (it may already have them). Say so." };
      const shown = ideas.cards.map((c) => ({ rule: c.text, now: c.now, status: c.status }));
      if (!proposing) return { status: "suggested", suggestions: shown, note: "Ideas only: nothing is saved. Say they can be added from the treasury's Rules tab, and read the rules out in plain words." };
      for (const c of ideas.cards) {
        const recorded = propose({ kind: "add_rule", text: c.text, check: c.check, preview: c.preview, note: c.note });
        if (isRefusal(recorded)) return recorded;
      }
      return { status: "proposed", suggestions: shown, note: PROPOSED_NOTE };
    });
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
    /** The find_my_squads tool exists only when the server wired the search (never in a group chat). */
    canFindSquads: deps.squads !== undefined && proposing === undefined,
    /** The multisig this turn's Squads activity traced a wallet to, if any. */
    vaultLinkOf: (address: string): string | null => vaultLinks.get(address) ?? null,
    findMySquads,
    /** True once find_my_squads ran this turn. */
    squadsRequested: () => squadsRun !== null,
    /** The Squads found (or "log in first"), once the search ends; null when find_my_squads was not called. */
    squadsOutcome: (): Promise<SquadsOutcome | null> => squadsRun ?? Promise.resolve(null),
    extract,
    inspect,
    activity,
    holdings,
    transfers,
    ruleStatus,
    coinMarket: async (names: readonly string[], by: By) => (market ? await market.coinMarket(names, by) : unavailable),
    coinNews: async (name: string, by: By) => (market ? await market.coinNews(name, by) : unavailable),
    marketOverview: async (by: By) => (market ? await market.marketOverview(by) : unavailable),
    holdingsBreakdown: (address: string, by: By) => readTreasury(address, by, (target) => reads.holdingsBreakdown(target, by)),
    alertHistory: (address: string, days: number | undefined, by: By) => readTreasury(address, by, (target) => reads.alertHistory(target, days, by)),
    voteStatus: (address: string, by: By) => readTreasury(address, by, (target) => reads.voteStatus(target, by)),
    holdingLiquidity: (address: string, coin: string | undefined, by: By) => readTreasury(address, by, (target) => reads.holdingLiquidity(target, coin, by)),
    suggestRules,
    runChecks,
    compileRule,
    listRules,
    draftVote,
    changeRule,
    chooseRule,
    rename,
    /** Treasuries renamed this turn: the page refreshes its sidebar and header. */
    renamed: (): ChatRename[] => [...renamed],
    /**
     * Whether the model may end a proposing group's turn without proposing anything after reading the rules: only
     * when they were read by rule_status (the read-only tool), or when it is the only way to read them. After
     * list_rules (the change flow's tool) the member's ask must end in a proposal or the buttons: a model left
     * that way out used it for "pause the single coin rule" (live check, 2026-12-06).
     */
    mayLeaveUnchanged: () => rulesReadBy !== "list_rules" || deps.rules === undefined,
    /** Whether a rule id is one list_rules or rule_status returned this turn (the only ids a trace may keep). */
    isListedRule: (id: string): boolean => listedRules.has(id),
    /** True once list_rules returned rules this turn: draft_vote has ids to work with. */
    hasListedRules: () => listedRules.size > 0,
    /** The rename tool exists only when the server wired it, or in a group chat (where it only proposes). */
    canRename: deps.rename !== undefined || proposing !== undefined,
    /** The vote tools exist only when the server wired them. */
    canDraftVotes: deps.votes !== undefined,
    /** The market, news and transfers tools exist only when the server wired CoinGecko reads. */
    canMarket: deps.coingecko !== undefined,
    /** rule_status exists only when the server wired the rules read. */
    canRuleStatus: deps.rules !== undefined,
    /** The treasury reads exist only when their dependency is wired. */
    canBreakdown: reads.canBreakdown,
    canLiquidity: reads.canLiquidity,
    canAlertHistory: reads.canAlertHistory,
    canVoteStatus: reads.canVoteStatus,
    canSuggestRules: deps.suggestRules !== undefined,
    /** A group chat where the tools only propose: change_rule exists, and the vote and rename tools record instead of running. */
    proposing: proposing !== undefined,
    /** Changes proposed this turn, for an admin to confirm. */
    actions: (): ProposedAction[] => [...actions],
    /** The rules offered as buttons this turn, when more than one fit. */
    ruleChoice: (): RuleChoice | undefined => offered,
    /** True when the model called a tool that asks for a change, even one that was refused. */
    changeRequested: () => changeAttempts > 0,
    /** Votes drafted (or found open) this turn. */
    votes: (): ChatVote[] => [...votes],
    /** The rules compiled from this message, in the order the model sent them. */
    proposals: (): CompileResult[] => [...proposals],
    classify: (): Classification | null => classifyOnboarding({ candidates: subjects(), inspections: [...inspections.values()], own, pinnedNetworks: decidedPins() }),
    undecidedReason: (): UndecidedReason => undecidedReason({ candidates: subjects(), inspections: [...inspections.values()], own, pinnedNetworks: decidedPins() }),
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
