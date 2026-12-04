/**
 * Live eval of Thresh: real model (role "fast") + real Solana RPC + real
 * CoinGecko, over a fixed table of chat turns, sent through the same
 * sanitizer as the route. Asserts the kind (from tools), which tools ran for
 * the MODEL (rows the fallback checks started do not count; a call the
 * inspection made pointless, e.g. balances of a token mint, is skipped with
 * no row and no network call), at most 3 model calls, that a plain question
 * runs no tool at all, that a rule is noted and never claimed as saved, and
 * that no dollar figure appears unless get_holdings ran in that turn. Prints
 * a pass/fail table; exits 1 on any miss. Never prints env values or raw errors.
 * Run: pnpm agent:eval
 */
import { config } from "dotenv";

import { getModel } from "@/features/agent/application/get-model";
import { runOnboarding, type OnboardingRun } from "@/features/agent/application/onboarding-agent";
import { sanitizeChat } from "@/features/agent/domain/chat-history";
import { watchTarget, type OnboardKind, type OnboardToolName } from "@/features/agent/domain/onboarding";
import { RULE_NOTED_LINE } from "@/features/agent/domain/onboarding-copy";
import { createServerOnboardingDeps } from "@/features/agent/presentation/onboard-route";
import { JITO_VAULT, PYTH_OPS_VAULT } from "@/features/treasury/domain/public-treasuries";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

config({ quiet: true });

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
};

const ALL_TOOLS: OnboardToolName[] = ["extract_candidates", "inspect_solana_account", "squads_activity", "get_holdings"];

const CASES: Case[] = [
  { name: "hi", text: "hi", kind: "none", never: ALL_TOOLS },
  { name: "what can you do?", text: "what can you do?", kind: "none", never: ALL_TOOLS },
  { name: "what is a Squads multisig?", text: "what is a Squads multisig?", kind: "none", never: ALL_TOOLS, answerMatches: [/multisig|shared|approve|members/i] },
  { name: "off topic", text: "what is the best pizza in Naples?", kind: "none", never: ALL_TOOLS },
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
    name: "follow-up about an earlier address",
    earlier: [{ text: `check ${PYTH_VAULT}` }],
    text: "how much does it hold now?",
    kind: "wallet",
    network: "mainnet",
    calls: ["get_holdings"],
    never: ["extract_candidates"],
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

type Row = { name: string; expected: string; got: string; tools: string; calls: string; ms: number; misses: string[] };

/** The text the user reads for a turn: an address turn's summary, else the plain reply. */
function answerOf(run: OnboardingRun): string {
  return run.result?.summary ?? run.undecidedLine ?? run.reply ?? "";
}

function check(c: Case, run: OnboardingRun): string[] {
  const misses: string[] = [];
  const result = run.result;
  const answer = answerOf(run);
  if (run.agent !== "answered") misses.push("model offline (fallback ran)");
  if (run.agent === "answered" && (run.modelCalls ?? Infinity) > MAX_MODEL_CALLS) misses.push(`${run.modelCalls ?? "?"} model calls`);
  if (c.kind === "none") {
    if (result) misses.push(`kind ${result.kind} on a plain turn`);
    if (run.steps.length > 0) misses.push("a tool ran on a plain turn");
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
  for (const tool of c.calls ?? []) if (!byModel.has(tool)) misses.push(`no ${tool}`);
  for (const tool of c.never ?? []) if (byModel.has(tool)) misses.push(`called ${tool}`);
  if (c.network === "devnet") {
    const devnetInspect = run.steps.some((s) => s.by === "agent" && s.id.startsWith("inspect:devnet:"));
    if (!devnetInspect) misses.push("no devnet inspect");
  }
  if (answer.trim().length < 5) misses.push("empty answer");
  // No made-up numbers: a dollar figure needs a balance reading from this turn.
  const readBalances = run.steps.some((s) => s.tool === "get_holdings" && s.status === "done" && s.dataSource === "coingecko");
  if (answer.includes("$") && !readBalances) misses.push("$ figure without get_holdings");
  for (const pattern of c.answerMatches ?? []) if (!pattern.test(answer)) misses.push(`answer lacks ${pattern}`);
  if (c.rule) {
    if (!answer.includes(RULE_NOTED_LINE)) misses.push("rule not noted");
    if (SAVED_CLAIM.test(answer.replace(RULE_NOTED_LINE, ""))) misses.push("claims a rule is saved");
  }
  return misses;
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
async function runTurn(messages: Message[]): Promise<OnboardingRun> {
  const chat = sanitizeChat(messages);
  if (!chat) throw new Error("the eval built an empty conversation");
  return runOnboarding({ text: chat.text, history: chat.history, deps: createServerOnboardingDeps(), model: () => getModel("fast") });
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
    const run = await runTurn(messages);
    misses.push(...check(c, run));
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
  const failed = rows.filter((r) => r.misses.length).length;
  console.log("");
  console.log(failed ? `${failed} of ${rows.length} failed` : `all ${rows.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => {
  const e = error as { name?: string; message?: string };
  // Our own config errors name env vars only; anything else: name only.
  const ours = /^AI_(MODEL|PROXY)_|COIN_GECKO_KEY/.test(e.message ?? "");
  console.error(ours ? `FAIL: ${e.message}` : `FAIL: ${e.name ?? "Error"}`);
  process.exit(1);
});
