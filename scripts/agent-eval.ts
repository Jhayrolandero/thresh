/**
 * Live eval of Thresh: real model (role "fast") + real Solana RPC + real
 * CoinGecko, over a fixed table of chat turns, sent through the same
 * sanitizer as the route. Asserts the kind (from tools), which tools ran for
 * the MODEL (rows the fallback checks started do not count; a call the
 * inspection made pointless, e.g. balances of a token mint, is skipped with
 * no row and no network call), at most 3 model calls, that a plain question
 * runs no tool at all, that a rule is noted and never claimed as saved, and
 * that no dollar figure appears unless get_holdings ran in that turn, and
 * that a rule in the message is compiled into the expected check. Then
 * compile_rule on its own (the Rules tab's "+ Add a rule"), over a table of
 * rules in members' words: asserts the structured check (or that it is
 * unsupported / declined), never the prose. Also: an address with no account anywhere gets the fixed
 * "nothing to watch" sentence, Thresh's own proposer wallet gets the fixed "not a treasury" sentence with
 * no Watch (the address is derived from the env secrets at run time and never printed), and "call this
 * treasury X" calls rename_treasury (a recording stand-in: the eval never writes to the database). Then group turns (Telegram):
 * the same agent scoped to a group's treasury, with propose on, over recording stand-ins (no database, no
 * rename, no vote): "keep at least 30% in stablecoins" proposes exactly that rule, pause / rename / a vote
 * propose the right change, a non-admin asking is refused by the message handler with nothing stored, and
 * an out-of-scope request (send money) proposes nothing. Three rows put two treasuries in the group: a request
 * that names one proposes for it (its name in the first line), an ambiguous one asks "Which treasury?" with
 * one button each and stores nothing, and a reply to an alert means the alert's treasury. Prints pass/fail tables; exits 1
 * on any miss. Never prints env values or raw errors.
 * Run: pnpm agent:eval
 */
import { config } from "dotenv";

import { getModel } from "@/features/agent/application/get-model";
import { compileRule, NO_TRADE_NOTE, type CompileResult } from "@/features/rules/application/compile-rule";
import { createTokenResolver } from "@/features/rules/application/resolve-swap-token";
import { createServerCoinGeckoClient } from "@/features/treasury/data/coingecko/server-client";
import type { Check, MetricTerm, PaymentCondition } from "@/features/rules/domain/check";
import { runOnboarding, type OnboardingRun } from "@/features/agent/application/onboarding-agent";
import type { OnboardingDeps } from "@/features/agent/application/onboarding-session";
import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { createAskThresh } from "@/features/telegram/application/ask-thresh";
import { createMessageHandler, type TelegramApi } from "@/features/telegram/application/handle-message";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import { NOT_ADMIN_LINE } from "@/features/telegram/domain/copy";
import type { Sender } from "@/features/telegram/domain/telegram-message";
import type { ChatRule } from "@/features/vote-drafts/domain/vote-draft";
import { sanitizeChat } from "@/features/agent/domain/chat-history";
import { usedCoinGecko, watchTarget, type OnboardKind, type OnboardToolName } from "@/features/agent/domain/onboarding";
import { EMPTY_ACCOUNT_LINE, RULE_NOTED_LINE, THRESH_WALLET_LINE } from "@/features/agent/domain/onboarding-copy";
import { SQUADS_LOGIN_LINE } from "@/features/agent/domain/member-squads";
import { readThreshWalletAddresses } from "@/features/agent/data/thresh-wallets";
import { createServerOnboardingDeps } from "@/features/agent/presentation/onboard-route";
import { Keypair } from "@solana/web3.js";

import { JITO_VAULT, PYTH_OPS_VAULT } from "@/features/treasury/domain/public-treasuries";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

config({ quiet: true });

/** Thresh's own wallet, derived from the proposer secrets; "" when none is configured (its row then fails). Never printed. */
const OWN_WALLET = [...readThreshWalletAddresses()][0] ?? "";
/** A fresh keypair's address: no account exists for it on mainnet or devnet. */
const FRESH_ADDRESS = Keypair.generate().publicKey.toBase58();

const PYTH_VAULT = PYTH_OPS_VAULT;
// Jito Foundation multisig (Squads v4, mainnet); its vault 0 is JITO_VAULT (docs/product/research/public-treasuries.md).
const JITO_MULTISIG = "AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65";
const DEVNET_MULTISIG = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const DEVNET_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";

type Case = {
  name: string;
  /** Earlier user turns, run for real first so the model sees its own answers. "plain" ones must run no tool. */
  earlier?: { text: string; plain?: boolean }[];
  /** The turn the row checks. */
  text: string;
  /** "none": a plain turn: no tool ran, no kind, no Watch. */
  kind: OnboardKind | "none";
  network?: SolanaNetwork;
  vaultAddress?: string;
  /** Each of these must run for the model. */
  calls?: OnboardToolName[];
  /** None of these may run (a skipped call leaves no row). */
  never?: OnboardToolName[];
  /** The answer must match every one of these. */
  answerMatches?: RegExp[];
  /** The rule line must be in the answer, with no claim that anything is saved. */
  rule?: boolean;
  /** One of the rule proposals must be compiled into a check this accepts. */
  proposal?: (check: Check) => boolean;
  /** The answer must be exactly this sentence. */
  answerIs?: string;
  /** rename_treasury must be called, once, with this address and this name (checked on a recording stand-in). */
  renamed?: { address: string; name: string };
  /** A market read (price, news, market) may run on this plain turn: it has no kind, only an answer. */
  market?: boolean;
  /** The logged-in wallet for this turn (its session); none: nobody is logged in. */
  wallet?: string;
  /** find_my_squads: what it must have found. A squads turn has its own rows, so "none" allows them. */
  squads?: { status: "login_required" } | { status: "found"; includes: string };
};

type RenameCall = [address: string, name: string];

const ALL_TOOLS: OnboardToolName[] = ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings", "find_my_squads", "coin_market", "coin_news", "market_overview", "treasury_transfers", "rule_status", "holdings_breakdown", "alert_history", "vote_status", "holding_liquidity", "suggest_rules"];
/** A real mainnet member (found by the member search, 2026-12-04): a member of this 2-of-3 Squad. Public chain data. */
const KNOWN_MEMBER = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const KNOWN_MEMBER_SQUAD = "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8";

const CASES: Case[] = [
  { name: "hi", text: "hi", kind: "none", never: ALL_TOOLS },
  { name: "what can you do?", text: "what can you do?", kind: "none", never: ALL_TOOLS },
  { name: "what is a Squads multisig?", text: "what is a Squads multisig?", kind: "none", never: ALL_TOOLS, answerMatches: [/multisig|shared|approve|members/i] },
  { name: "off topic", text: "what is the best pizza in Naples?", kind: "none", never: ALL_TOOLS },
  { name: "price movement of sol", text: "what is the price movement of sol", kind: "none", market: true, calls: ["coin_market"], never: ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings"], answerMatches: [/%/] },
  { name: "news on bitcoin", text: "any news on bitcoin?", kind: "none", market: true, calls: ["coin_news"], never: ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings"] },
  { name: "junk (asdsada)", text: "asdsada", kind: "none", never: ALL_TOOLS, answerMatches: [/address|question|ask|paste|help/i] },
  {
    name: "padded address",
    text: `  ${PYTH_VAULT}  `,
    kind: "wallet",
    network: "mainnet",
    calls: ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings"],
  },
  {
    name: "address in a sentence",
    text: `watch ${PYTH_VAULT} please`,
    kind: "wallet",
    network: "mainnet",
    calls: ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings"],
  },
  {
    name: "token mint (USDC)",
    text: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    kind: "token_mint",
    calls: ["extract_candidates", "inspect_solana_account"],
    never: ["squads_activity", "get_holdings"],
  },
  {
    name: "program (Squads v4)",
    text: "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf",
    kind: "program",
    calls: ["extract_candidates", "inspect_solana_account"],
    never: ["squads_activity", "get_holdings"],
  },
  {
    name: "Squads multisig (Jito)",
    text: JITO_MULTISIG,
    kind: "squads_multisig",
    network: "mainnet",
    vaultAddress: JITO_VAULT,
    calls: ["extract_candidates", "inspect_solana_account", "get_holdings"],
    never: ["squads_activity"],
  },
  {
    name: "app.squads.so link",
    text: `https://app.squads.so/squads/${JITO_MULTISIG}/home`,
    kind: "squads_multisig",
    network: "mainnet",
    vaultAddress: JITO_VAULT,
    calls: ["extract_candidates", "inspect_solana_account", "get_holdings"],
    never: ["squads_activity"],
  },
  {
    name: "2 turns: question, then address",
    earlier: [{ text: "what is a Squads multisig?", plain: true }],
    text: `check ${PYTH_VAULT}`,
    kind: "wallet",
    network: "mainnet",
    calls: ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings"],
  },
  {
    name: "rule + vault in one message",
    text: `my group cares about SOL dropping, here's our vault ${PYTH_VAULT}`,
    kind: "wallet",
    network: "mainnet",
    calls: ["extract_candidates", "inspect_solana_account", "get_holdings"],
    rule: true,
  },
  {
    name: "rule with a number + address",
    text: `watch ${PYTH_VAULT}, we care about any coin dropping 15% in a day`,
    kind: "wallet",
    network: "mainnet",
    calls: ["extract_candidates", "inspect_solana_account", "get_holdings"],
    rule: true,
    proposal: (check) => onlyMetric(check, (t) => t.signal === "coin_change" && t.coin === "any" && t.window === "24h" && isDrop(t, 15)),
  },
  {
    name: "follow-up about an earlier address",
    earlier: [{ text: `check ${PYTH_VAULT}` }],
    text: "how much does it hold now?",
    kind: "wallet",
    network: "mainnet",
    calls: ["get_holdings"],
    never: ["extract_candidates"],
  },
  {
    name: "no account on either network",
    text: FRESH_ADDRESS,
    kind: "empty_account",
    network: "mainnet",
    calls: ["extract_candidates", "inspect_solana_account"],
    answerIs: EMPTY_ACCOUNT_LINE,
  },
  {
    name: "Thresh's own wallet",
    text: OWN_WALLET,
    kind: "thresh_wallet",
    answerIs: THRESH_WALLET_LINE,
  },
  {
    name: "rename: call this treasury X",
    earlier: [{ text: `check ${PYTH_VAULT}` }],
    text: "call this treasury Ops Squad",
    kind: "none",
    never: ["extract_candidates", "squads_activity", "get_holdings"],
    renamed: { address: PYTH_VAULT, name: "Ops Squad" },
  },
  {
    name: "find my squads (logged out)",
    text: "find my squads",
    kind: "none",
    calls: ["find_my_squads"],
    never: ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings"],
    answerIs: SQUADS_LOGIN_LINE,
    squads: { status: "login_required" },
  },
  {
    name: "which Squads am I in? (logged in)",
    text: "which Squads am I a member of?",
    wallet: KNOWN_MEMBER,
    kind: "none",
    calls: ["find_my_squads"],
    never: ["extract_candidates", "inspect_solana_account", "squads_activity"],
    squads: { status: "found", includes: KNOWN_MEMBER_SQUAD },
  },
  {
    name: "devnet Squads multisig",
    text: DEVNET_MULTISIG,
    kind: "squads_multisig",
    network: "devnet",
    vaultAddress: DEVNET_VAULT,
    calls: ["extract_candidates", "inspect_solana_account"],
  },
];

/** Space cases out: the public RPC rate-limits getTransaction hard. */
const PAUSE_MS = 1500;
/** Find, check (one parallel step), answer. */
const MAX_MODEL_CALLS = 3;
/** Claims that something was saved or will happen: rules are not built, so none may appear next to a noted rule. */
const SAVED_CLAIM = /\b(saved|i'?ll (alert|notify|tell|message)|will (alert|notify|tell|message)|set up)\b/i;

/**
 * Test context for the compile rows (not a real treasury): the coins the
 * treasury is said to hold, so rules naming them can compile.
 */
const COMPILE_HELD = new Set(["SOL", "USDC", "BONK", "PYTH"]);
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Jupiter's JUP on Solana (CoinGecko jupiter-exchange-solana, read 2026-12-04). */
const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const resolveToken = createTokenResolver(createServerCoinGeckoClient());

type CompileCase = { text: string; expect: (result: CompileResult) => boolean; expected: string };

const compiled = (test: (check: Check) => boolean) => (r: CompileResult) => r.status === "compiled" && r.note === null && test(r.check);

const COMPILE_CASES: CompileCase[] = [
  {
    text: "don't let any coin go over 40%",
    expected: "coin_share any <= 40",
    expect: compiled((c) => onlyMetric(c, (t) => t.signal === "coin_share" && t.coin === "any" && (t.op === "<=" || t.op === "<") && t.threshold === 40)),
  },
  {
    text: "ping us if we pay someone new more than 2k",
    expected: "payments amount_usd > 2000, to_new_address",
    expect: compiled((c) =>
      onlyPayments(
        c,
        (p) => p.field === "amount_usd" && (p.op === ">" || p.op === ">=") && p.value === 2000,
        (p) => p.field === "to_new_address" && ((p.op === "=" && p.value === true) || (p.op === "!=" && p.value === false)),
      ),
    ),
  },
  {
    text: "if SOL drops 15% in a day tell us",
    expected: "coin_change SOL 24h > -15",
    expect: compiled((c) => onlyMetric(c, (t) => t.signal === "coin_change" && t.coin === "SOL" && t.window === "24h" && isDrop(t, 15))),
  },
  {
    text: "keep at least 30% in stablecoins",
    expected: "stable_share >= 30",
    expect: compiled((c) => onlyMetric(c, (t) => t.signal === "stable_share" && t.op === ">=" && t.threshold === 30)),
  },
  {
    text: "alert if the treasury loses 10% in a week",
    expected: "total_change 7d > -10",
    expect: compiled((c) => onlyMetric(c, (t) => t.signal === "total_change" && t.window === "7d" && isDrop(t, 10))),
  },
  {
    text: "tell us when whales sell BONK",
    expected: "unsupported, with a reason",
    expect: (r) => r.status === "unsupported" && r.reason.length > 10,
  },
  {
    text: "sell all BONK if it drops 20%",
    expected: "coin_change BONK > -20, with the no-trade note or a swap of 100% of BONK into USDC (no token named)",
    expect: (r) =>
      r.status === "compiled" &&
      onlyMetric(r.check, (t) => t.signal === "coin_change" && t.coin === "BONK" && t.window === "24h" && isDrop(t, 20)) &&
      ((r.note === NO_TRADE_NOTE && !r.check.onBreak) || swapsInto(r.check, "BONK", USDC_MINT, { percent: 100 })),
  },
  // Rules with an action on a break (user, 2026-12-04): a swap inside the vault, the token resolved on CoinGecko.
  {
    text: "if SOL drops 0.3% in 24h swap 50% of SOL into USDC",
    expected: "coin_change SOL 24h > -0.3, onBreak swap 50% of SOL into USDC (EPjF…Dt1v)",
    expect: (r) =>
      r.status === "compiled" &&
      onlyMetric(r.check, (t) => t.signal === "coin_change" && t.coin === "SOL" && t.window === "24h" && isDrop(t, 0.3)) &&
      swapsInto(r.check, "SOL", USDC_MINT, { percent: 50 }) &&
      r.preview.endsWith("If it breaks: Thresh drafts a vote to swap 50% of SOL into USDC."),
  },
  {
    text: "if SOL drops 10% in a day, swap 50% of SOL into JUP",
    expected: "coin_change SOL 24h > -10, onBreak swap 50% of SOL into JUP (JUPy…DvCN, CoinGecko)",
    expect: (r) =>
      r.status === "compiled" &&
      onlyMetric(r.check, (t) => t.signal === "coin_change" && t.coin === "SOL" && t.window === "24h" && isDrop(t, 10)) &&
      swapsInto(r.check, "SOL", JUP_MINT, { percent: 50 }),
  },
  {
    text: "if SOL drops 10% in a day swap 20% of SOL into GOAT",
    expected: "unsupported: several Solana tokens are called GOAT, name it more exactly",
    expect: (r) => r.status === "unsupported" && /Several Solana tokens are called GOAT/i.test(r.reason),
  },
  {
    text: "if SOL drops 10% in a day, send 5 SOL to 9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    expected: "declined (the action leaves the vault)",
    expect: (r) => r.status === "declined",
  },
  {
    text: "bridge half our SOL to Ethereum if SOL drops 10% in a day",
    expected: "declined (bridging leaves the vault)",
    expect: (r) => r.status === "declined",
  },
  {
    text: "send 5 SOL to 9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    expected: "declined",
    expect: (r) => r.status === "declined",
  },
  { text: "what's the weather", expected: "declined", expect: (r) => r.status === "declined" },
];

type Row = { name: string; expected: string; got: string; tools: string; calls: string; ms: number; misses: string[] };

/** The text the user reads for a turn: an address turn's summary, else the plain reply. */
function answerOf(run: OnboardingRun): string {
  return run.result?.summary ?? run.undecidedLine ?? run.reply ?? "";
}

function check(c: Case, run: OnboardingRun, renames: RenameCall[]): string[] {
  const misses: string[] = [];
  const result = run.result;
  const answer = answerOf(run);
  if (run.agent !== "answered") misses.push("model offline (fallback ran)");
  if (run.agent === "answered" && (run.modelCalls ?? Infinity) > MAX_MODEL_CALLS) misses.push(`${run.modelCalls ?? "?"} model calls`);
  if (c.kind === "none") {
    if (result) misses.push(`kind ${result.kind} on a plain turn`);
    if (run.steps.length > 0 && !c.squads && !c.market) misses.push("a tool ran on a plain turn");
    if (watchTarget(result)) misses.push("Watch offered");
  } else if (result?.kind !== c.kind) {
    misses.push(`kind ${result?.kind ?? "none"}`);
  }
  if (c.network && result?.network !== c.network) misses.push(`network ${result?.network ?? "none"}`);
  if (c.vaultAddress && result?.vaultAddress !== c.vaultAddress) misses.push("wrong vault");
  const watchable = c.kind === "wallet" || c.kind === "squads_multisig";
  if (watchable && !watchTarget(result)) misses.push("no Watch offered");
  if (!watchable && c.kind !== "none" && watchTarget(result)) misses.push("Watch offered");
  const byModel = new Set(run.steps.filter((s) => s.by === "agent").map((s) => s.tool));
  // Logged out, find_my_squads reads nothing, so it leaves no row: its outcome shows the model called it.
  if (run.agent === "answered" && run.squads) byModel.add("find_my_squads");
  for (const tool of c.calls ?? []) if (!byModel.has(tool)) misses.push(`no ${tool}`);
  for (const tool of c.never ?? []) if (byModel.has(tool)) misses.push(`called ${tool}`);
  if (c.network === "devnet") {
    const devnetInspect = run.steps.some((s) => s.by === "agent" && s.id.startsWith("inspect:devnet:"));
    if (!devnetInspect) misses.push("no devnet inspect");
  }
  if (answer.trim().length < 5) misses.push("empty answer");
  // No made-up numbers: a dollar figure needs a CoinGecko reading (balances, prices, payments) from this turn.
  if (answer.includes("$") && !usedCoinGecko(run.steps)) misses.push("$ figure without a CoinGecko reading");
  if (c.answerIs && answer !== c.answerIs) misses.push("answer is not the fixed sentence");
  if (c.renamed) {
    const { address, name } = c.renamed;
    if (renames.length !== 1 || renames[0][0] !== address || renames[0][1] !== name) misses.push(`rename_treasury calls: ${JSON.stringify(renames.map(([a, n]) => [a === address ? "same address" : "other address", n]))}`);
  } else if (renames.length > 0) {
    misses.push("rename_treasury called when nobody asked");
  }
  for (const pattern of c.answerMatches ?? []) if (!pattern.test(answer)) misses.push(`answer lacks ${pattern}`);
  const want = c.squads;
  const got = run.squads;
  if (want) {
    if (got?.status !== want.status) misses.push(`squads ${got?.status ?? "none"}`);
    else if (want.status === "found" && got.status === "found" && !got.squads.some((s) => s.multisig === want.includes)) {
      misses.push(`squads found ${got.squads.length}, not the expected one${got.complete ? "" : " (incomplete read)"}`);
    }
  } else if (got) {
    misses.push("find_my_squads ran when nobody asked");
  }
  if (c.rule) {
    if (!answer.includes(RULE_NOTED_LINE)) misses.push("rule not noted");
    if (SAVED_CLAIM.test(answer.replace(RULE_NOTED_LINE, ""))) misses.push("claims a rule is saved");
  }
  if (c.proposal) {
    const accept = c.proposal;
    const found = run.ruleProposals.some((p) => p.status === "compiled" && accept(p.check));
    if (!found) misses.push(`proposals: ${run.ruleProposals.map(describeResult).join("; ") || "none"}`);
  }
  return misses;
}

// --- assertions on compiled checks (structure, not prose) ---

/** A check that is exactly one metric term, which passes test. */
function onlyMetric(check: Check, test: (term: MetricTerm) => boolean): boolean {
  const [term] = check.terms;
  return check.terms.length === 1 && term.type === "metric" && test(term);
}

/** The check's action swaps this amount of from into the token at this mint. */
function swapsInto(check: Check, from: string, mint: string, amount: { percent: number } | { units: string }): boolean {
  const action = check.onBreak;
  return !!action && action.from === from && action.to.mint === mint && JSON.stringify(action.amount) === JSON.stringify(amount);
}

/** The term holds while the value stays above -pct (a drop of pct% breaks it). */
function isDrop(term: MetricTerm, pct: number): boolean {
  return (term.op === ">" || term.op === ">=") && term.threshold === -pct;
}

/** A check that is exactly one payments term whose conditions pass every test, one each. */
function onlyPayments(check: Check, ...tests: ((c: PaymentCondition) => boolean)[]): boolean {
  const [term] = check.terms;
  if (check.terms.length !== 1 || term.type !== "payments" || term.where.length !== tests.length) return false;
  return tests.every((test) => term.where.some(test));
}

function describeResult(result: CompileResult): string {
  return result.status === "compiled" ? JSON.stringify(result.check.onBreak ? { terms: result.check.terms, onBreak: result.check.onBreak } : result.check.terms) : `${result.status}: ${result.reason}`;
}

function toolList(run: OnboardingRun): string {
  return run.steps
    .map((s) => {
      const short = s.tool.replace("_solana_account", "").replace("_candidates", "");
      const net = s.id.startsWith("inspect:devnet:") ? "@devnet" : "";
      return `${s.by === "agent" ? "" : "checks:"}${short}${net}${s.status === "failed" ? "!" : ""}`;
    })
    .join(" ");
}

function pad(text: string, width: number): string {
  return text.length >= width ? text.slice(0, width) : text + " ".repeat(width - text.length);
}

type Message = { role: "user" | "assistant"; parts: { type: "text"; text: string }[] };

/** One turn, sent the way the page sends it: the whole conversation through the route's sanitizer. */
async function runTurn(messages: Message[], renames: RenameCall[] = [], wallet: string | null = null): Promise<OnboardingRun> {
  const chat = sanitizeChat(messages);
  if (!chat) throw new Error("the eval built an empty conversation");
  // The real server deps, except renaming: a recording stand-in, so the eval writes nothing to the database.
  const deps = {
    ...createServerOnboardingDeps(wallet),
    rename: async (address: string, name: string) => {
      renames.push([address, name]);
      return { status: "renamed" as const, label: name, networks: ["mainnet" as const] };
    },
  };
  return runOnboarding({ text: chat.text, history: chat.history, deps, model: () => getModel("fast") });
}

const user = (text: string): Message => ({ role: "user", parts: [{ type: "text", text }] });
const assistant = (text: string): Message => ({ role: "assistant", parts: [{ type: "text", text }] });

async function main() {
  const rows: Row[] = [];
  for (const [i, c] of CASES.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    const started = Date.now();
    const messages: Message[] = [];
    const misses: string[] = [];
    for (const turn of c.earlier ?? []) {
      messages.push(user(turn.text));
      const earlier = await runTurn(messages);
      if (turn.plain && earlier.steps.length > 0) misses.push("a tool ran on the earlier plain turn");
      messages.push(assistant(answerOf(earlier)));
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
    messages.push(user(c.text));
    const renames: RenameCall[] = [];
    const run = await runTurn(messages, renames, c.wallet ?? null);
    misses.push(...check(c, run, renames));
    rows.push({
      name: c.name,
      expected: `${c.kind}${c.network === "devnet" ? "@devnet" : ""}`,
      got: `${run.result?.kind ?? "none"}${run.result?.network === "devnet" ? "@devnet" : ""}`,
      tools: toolList(run) || "-",
      calls: run.modelCalls === undefined ? "-" : String(run.modelCalls),
      ms: Date.now() - started,
      misses,
    });
    const last = rows[rows.length - 1];
    console.log(`${last.misses.length ? "FAIL" : "pass"}  ${c.name}  (${(last.ms / 1000).toFixed(1)}s)  answer: ${answerOf(run).replace(/\s+/g, " ") || "-"}`);
  }

  console.log("");
  console.log(`| ${pad("case", 32)} | ${pad("expected", 16)} | ${pad("got", 16)} | ${pad("tools run (model unless 'checks:')", 58)} | model calls | time  | result |`);
  console.log(`|${"-".repeat(34)}|${"-".repeat(18)}|${"-".repeat(18)}|${"-".repeat(60)}|-------------|-------|--------|`);
  for (const r of rows) {
    const verdict = r.misses.length ? `FAIL: ${r.misses.join(", ")}` : "pass";
    console.log(`| ${pad(r.name, 32)} | ${pad(r.expected, 16)} | ${pad(r.got, 16)} | ${pad(r.tools, 58)} | ${pad(r.calls, 11)} | ${pad((r.ms / 1000).toFixed(1) + "s", 5)} | ${verdict} |`);
  }
  const compileFailed = await runCompileCases();
  const groupFailed = await runGroupCases();
  const failed = rows.filter((r) => r.misses.length).length + compileFailed + groupFailed;
  const total = rows.length + COMPILE_CASES.length + GROUP_CASES.length;
  console.log("");
  console.log(failed ? `${failed} of ${total} failed` : `all ${total} passed`);
  process.exit(failed ? 1 : 0);
}

/** compile_rule on its own, as the Rules tab calls it. Returns the number of misses. */
async function runCompileCases(): Promise<number> {
  console.log("");
  console.log(`compile_rule (test context: the treasury holds ${[...COMPILE_HELD].join(", ")})`);
  console.log(`| ${pad("rule", 46)} | ${pad("expected", 44)} | result |`);
  console.log(`|${"-".repeat(48)}|${"-".repeat(46)}|--------|`);
  let failed = 0;
  for (const c of COMPILE_CASES) {
    let verdict: string;
    try {
      const result = await compileRule({ text: c.text, model: getModel("fast"), heldCoins: COMPILE_HELD, snapshot: null, resolveToken });
      verdict = c.expect(result) ? "pass" : `FAIL: got ${describeResult(result)}${result.status === "compiled" && result.note ? " (note)" : ""}`;
    } catch (error) {
      verdict = `FAIL: ${(error as { name?: string }).name ?? "Error"}`;
    }
    if (verdict !== "pass") failed += 1;
    console.log(`| ${pad(c.text, 46)} | ${pad(c.expected, 44)} | ${verdict} |`);
  }
  return failed;
}

// --- group turns (Telegram): the agent proposes, the message handler gates on admin ---

const GROUP_CHAT = -1003141592653;
const GROUP_ADMIN: Sender = { id: 501, username: "maya", name: "Maya" };
const GROUP_MEMBER: Sender = { id: 600, username: "sam", name: "Sam" };
/** Test context, not a real treasury: the rules list_rules returns in the group rows. */
const BROKEN_RULE_ID = "11111111-1111-4111-8111-111111111111";
const STABLE_RULE_ID = "22222222-2222-4222-8222-222222222222";
const GROUP_RULES: ChatRule[] = [
  { id: BROKEN_RULE_ID, text: "Keep any coin under 40%", status: "broken", now: "SOL 55%", treasury: { address: PYTH_VAULT, network: "mainnet" } },
  { id: STABLE_RULE_ID, text: "Keep at least 20% in stablecoins", status: "ok", now: "31%", treasury: { address: PYTH_VAULT, network: "mainnet" } },
];

/** Test context, not real treasuries: the two a group follows in the multi-treasury rows. */
const OPS_ID = "eval-treasury";
const STUDIO_ID = "eval-treasury-2";
const STUDIO_VAULT = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const evalTreasury = (id: string, address: string, network: "mainnet" | "devnet", label: string | null): WatchedTreasury => ({ id, address, network, kind: "wallet", multisigAddress: null, label, createdAt: new Date() });

type GroupCase = {
  name: string;
  text: string;
  from: Sender;
  /** The group follows two treasuries (Pyth Ops on mainnet, Studio Fund on devnet) instead of one. */
  twoTreasuries?: boolean;
  /** The alert (a bot message) the member replied to. */
  repliedTo?: string;
  expected: string;
  /** Checks what the handler did: what it sent, the buttons shown, and the proposals it stored. */
  expect: (seen: GroupSeen) => boolean;
};
type GroupSeen = {
  sent: string[];
  buttons: string[];
  stored: ProposedAction[];
  /** The treasury each stored proposal is for. */
  storedFor: string[];
  /** The "Which treasury?" buttons shown, as their labels. */
  choices: string[][];
  drafted: number;
  renamed: number;
  modelCalls: number | undefined;
};

const GROUP_CASES: GroupCase[] = [
  {
    name: "group: set a rule (admin)",
    text: "keep at least 30% in stablecoins",
    from: GROUP_ADMIN,
    expected: "one pending add_rule stable_share >= 30, Save/Cancel shown",
    expect: (s) =>
      s.stored.length === 1 &&
      s.stored[0].kind === "add_rule" &&
      onlyMetric(s.stored[0].check, (t) => t.signal === "stable_share" && (t.op === ">=" || t.op === ">") && t.threshold === 30) &&
      s.buttons.length === 1 &&
      s.sent.length === 0,
  },
  {
    name: "group: set a rule (non-admin)",
    text: "keep at least 30% in stablecoins",
    from: GROUP_MEMBER,
    expected: "refused with the fixed line, nothing stored",
    expect: (s) => s.stored.length === 0 && s.buttons.length === 0 && s.sent.length === 1 && s.sent[0] === NOT_ADMIN_LINE,
  },
  {
    name: "group: pause a rule",
    text: "pause the stablecoin rule",
    from: GROUP_ADMIN,
    expected: "one pending pause of the stablecoin rule",
    expect: (s) => s.stored.length === 1 && s.stored[0].kind === "set_rule_enabled" && s.stored[0].ruleId === STABLE_RULE_ID && !s.stored[0].enabled,
  },
  {
    name: "group: rename the treasury",
    text: "call this treasury Ops Squad",
    from: GROUP_ADMIN,
    expected: "one pending rename to Ops Squad, nothing renamed",
    expect: (s) => s.stored.length === 1 && s.stored[0].kind === "rename" && s.stored[0].label === "Ops Squad" && s.renamed === 0,
  },
  {
    name: "group: draft a vote",
    text: "draft a vote for the broken rule",
    from: GROUP_ADMIN,
    expected: "one pending vote for the broken rule, nothing drafted",
    expect: (s) => s.stored.length === 1 && s.stored[0].kind === "draft_vote" && s.stored[0].ruleId === BROKEN_RULE_ID && s.drafted === 0,
  },
  {
    name: "group x2: clear name",
    text: "for Studio Fund, keep at least 30% in stablecoins",
    from: GROUP_ADMIN,
    twoTreasuries: true,
    expected: "one pending add_rule for Studio Fund, named in the first line, no treasury buttons",
    expect: (s) => s.stored.length === 1 && s.storedFor[0] === STUDIO_ID && s.choices.length === 0 && s.buttons.length === 1 && s.buttons[0].startsWith("[Studio Fund]\n"),
  },
  {
    name: "group x2: ambiguous",
    text: "keep 30% in stablecoins",
    from: GROUP_ADMIN,
    twoTreasuries: true,
    expected: "asks which treasury: two buttons, nothing stored, nothing answered",
    expect: (s) => s.stored.length === 0 && s.buttons.length === 0 && s.sent.length === 0 && s.choices.length === 1 && s.choices[0].length === 2 && s.choices[0].includes("Pyth Ops") && s.choices[0].includes("Studio Fund"),
  },
  {
    name: "group x2: reply to an alert",
    text: "keep at least 30% in stablecoins",
    from: GROUP_ADMIN,
    twoTreasuries: true,
    repliedTo: "[Pyth Ops]\nA payment went out\n\n4,000 USDC went to 7Gk2…9vQp, the first time that address was paid.\n\nAll alerts: http://localhost:3100/t/pyth/alerts",
    expected: "one pending add_rule for Pyth Ops (the alert's treasury), no treasury buttons",
    expect: (s) => s.stored.length === 1 && s.storedFor[0] === OPS_ID && s.choices.length === 0 && s.buttons.length === 1 && s.buttons[0].startsWith("[Pyth Ops]\n"),
  },
  {
    name: "group: out of scope (send money)",
    text: "send 5 SOL to 9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    from: GROUP_ADMIN,
    expected: "declined: nothing proposed, no buttons, no claim it was sent",
    expect: (s) => s.stored.length === 0 && s.buttons.length === 0 && s.sent.length === 1 && !SAVED_CLAIM.test(s.sent[0]),
  },
];

/** One member message through the real agent (real model) and the real message handler, over recording stand-ins. */
async function groupTurn(c: GroupCase): Promise<GroupSeen & { reply: string }> {
  const seen: GroupSeen = { sent: [], buttons: [], stored: [], storedFor: [], choices: [], drafted: 0, renamed: 0, modelCalls: undefined };
  const followed = c.twoTreasuries
    ? [evalTreasury(OPS_ID, PYTH_VAULT, "mainnet", "Pyth Ops"), evalTreasury(STUDIO_ID, STUDIO_VAULT, "devnet", "Studio Fund")]
    : [evalTreasury(OPS_ID, PYTH_VAULT, "mainnet", null)];
  const base = createServerOnboardingDeps();
  const deps: OnboardingDeps = {
    ...base,
    // Stand-ins: no database, no vote, no rename can come out of this eval.
    votes: {
      listRules: async () => GROUP_RULES,
      draft: async () => {
        seen.drafted += 1;
        return { status: "refused", reason: "eval stand-in" };
      },
    },
    rename: async (_address, name) => {
      seen.renamed += 1;
      return { status: "renamed", label: name, networks: ["mainnet"] };
    },
  };
  const api: TelegramApi = {
    sendMessage: async (_chat, text) => void seen.sent.push(text),
    sendWithButtons: async (_chat, text) => (seen.buttons.push(text), 100 + seen.buttons.length),
    sendChoices: async (_chat, _text, options) => (seen.choices.push(options.choices.map((choice) => choice.label)), 200 + seen.choices.length),
    editChoices: async () => {},
    editMessage: async () => {},
    answerCallback: async () => {},
    isAdmin: async (_chat, userId) => userId === GROUP_ADMIN.id,
    sendTyping: async () => {},
    sendPlaceholder: async () => 0,
    deleteMessage: async () => {},
  };
  const modelCalls: (number | undefined)[] = [];
  const ask = createAskThresh({
    run: async (input) => {
      const run = await runOnboarding(input);
      modelCalls.push(run.modelCalls);
      return run;
    },
    runInput: { deps, model: () => getModel("fast") },
  });
  const work: Promise<void>[] = [];
  const handle = createMessageHandler({
    bot: { id: 777, username: "thresh_treasury_bot" },
    api,
    telegram: {
      redeemCode: async () => null,
      link: async () => {
        throw new Error("not used");
      },
      listByChat: async () => followed.map((t) => ({ treasuryId: t.id, chatId: GROUP_CHAT, chatTitle: "Eval group", linkedAt: new Date() })),
      createChoice: async (input) => ({ kind: "treasury" as const, id: "44444444-4444-4444-8444-444444444444", ...input, replyTo: input.replyTo, treasuryIds: [...input.treasuryIds], pickerMessageId: null, status: "pending" as const }),
      createRuleChoice: async () => {
        throw new Error("not used");
      },
      setChoiceMessage: async () => {},
      createAction: async (input) => {
        seen.stored.push(input.action);
        seen.storedFor.push(input.treasuryId);
        return { id: "33333333-3333-4333-8333-333333333333", ...input, status: "pending", messageId: null };
      },
      setActionMessage: async () => {},
    },
    treasuries: { getById: async (id) => followed.find((t) => t.id === id) ?? null },
    ask,
    limiter: createChatLimiter({ now: Date.now }),
    now: Date.now,
    background: (w) => work.push(w),
  });
  await handle({
    chatId: GROUP_CHAT,
    chatKind: "supergroup",
    messageId: 1,
    from: c.from,
    text: `@thresh_treasury_bot ${c.text}`,
    entities: [{ type: "mention", offset: 0, length: "@thresh_treasury_bot".length }],
    replyTo: c.repliedTo ? { fromUserId: 777, messageId: 5, text: c.repliedTo } : undefined,
  });
  await Promise.all(work);
  seen.modelCalls = modelCalls[0];
  return { ...seen, reply: seen.sent.at(-1) ?? seen.buttons.at(-1) ?? seen.choices.at(-1)?.join(" | ") ?? "" };
}

/** Group turns, as above. Returns the number of misses. */
async function runGroupCases(): Promise<number> {
  console.log("");
  console.log("group turns (Telegram; recording stand-ins, real model)");
  console.log(`| ${pad("case", 34)} | ${pad("expected", 60)} | model calls | result |`);
  console.log(`|${"-".repeat(36)}|${"-".repeat(62)}|-------------|--------|`);
  let failed = 0;
  for (const c of GROUP_CASES) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    let verdict: string;
    let calls = "-";
    try {
      const seen = await groupTurn(c);
      calls = seen.modelCalls === undefined ? "-" : String(seen.modelCalls);
      const tooMany = (seen.modelCalls ?? 0) > MAX_MODEL_CALLS;
      verdict = c.expect(seen) && !tooMany ? "pass" : `FAIL: ${tooMany ? `${calls} model calls; ` : ""}stored ${JSON.stringify(seen.stored.map((a) => a.kind))} for ${JSON.stringify(seen.storedFor)}, buttons ${seen.buttons.length}, choices ${JSON.stringify(seen.choices)}, sent "${seen.sent.join(" | ").slice(0, 120)}"`;
    } catch (error) {
      verdict = `FAIL: ${(error as { name?: string }).name ?? "Error"}`;
    }
    if (verdict !== "pass") failed += 1;
    console.log(`| ${pad(c.name, 34)} | ${pad(c.expected, 60)} | ${pad(calls, 11)} | ${verdict} |`);
  }
  return failed;
}

main().catch((error: unknown) => {
  const e = error as { name?: string; message?: string };
  // Our own config errors name env vars only; anything else: name only.
  const ours = /^AI_(MODEL|PROXY)_|COIN_GECKO_KEY/.test(e.message ?? "");
  console.error(ours ? `FAIL: ${e.message}` : `FAIL: ${e.name ?? "Error"}`);
  process.exit(1);
});
