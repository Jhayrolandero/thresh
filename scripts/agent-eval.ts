/**
 * Live eval of the onboarding agent: real model (role "fast") + real Solana
 * RPC + real CoinGecko, over a fixed table. Asserts the kind (from tools),
 * which tools ran for the MODEL (rows the fallback checks started do not
 * count; a call the inspection made pointless, e.g. balances of a token mint,
 * is skipped with no row and no network call), and at most 3 model calls
 * (find, check in parallel, answer). Prints a pass/fail table; exits 1 on any
 * miss. Never prints env values or raw errors.
 * Run: pnpm agent:eval
 */
import { config } from "dotenv";

import { getModel } from "@/features/agent/application/get-model";
import { runOnboarding, type OnboardingRun } from "@/features/agent/application/onboarding-agent";
import type { OnboardKind, OnboardToolName } from "@/features/agent/domain/onboarding";
import { createServerOnboardingDeps } from "@/features/agent/presentation/onboard-route";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

config({ quiet: true });

const PYTH_VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
// Jito Foundation multisig (Squads v4, mainnet), vault 0 = 8sjM83a4… (docs/product/research/public-treasuries.md).
const JITO_MULTISIG = "AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65";
const JITO_VAULT = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
const DEVNET_MULTISIG = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const DEVNET_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";

type Case = {
  name: string;
  text: string;
  kind: OnboardKind;
  network?: SolanaNetwork;
  vaultAddress?: string;
  /** Each of these must run for the model. */
  calls: OnboardToolName[];
  /** None of these may run (a skipped call leaves no row). */
  never?: OnboardToolName[];
};

const ALL_BUT_EXTRACT: OnboardToolName[] = ["inspect_solana_account", "squads_activity", "get_holdings"];

const CASES: Case[] = [
  { name: "garbage", text: "asdsada", kind: "not_an_address", calls: ["extract_candidates"], never: ALL_BUT_EXTRACT },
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

type Row = { name: string; expected: string; got: string; tools: string; calls: string; ms: number; misses: string[] };

function check(c: Case, run: OnboardingRun): string[] {
  const misses: string[] = [];
  const result = run.result;
  if (run.agent !== "answered") misses.push("model offline (fallback ran)");
  if (run.agent === "answered" && (run.modelCalls ?? Infinity) > MAX_MODEL_CALLS) misses.push(`${run.modelCalls ?? "?"} model calls`);
  if (result?.kind !== c.kind) misses.push(`kind ${result?.kind ?? "none"}`);
  if (c.network && result?.network !== c.network) misses.push(`network ${result?.network ?? "none"}`);
  if (c.vaultAddress && result?.vaultAddress !== c.vaultAddress) misses.push("wrong vault");
  const byModel = new Set(run.steps.filter((s) => s.by === "agent").map((s) => s.tool));
  for (const tool of c.calls) if (!byModel.has(tool)) misses.push(`no ${tool}`);
  for (const tool of c.never ?? []) if (byModel.has(tool)) misses.push(`called ${tool}`);
  if (c.network === "devnet") {
    const devnetInspect = run.steps.some((s) => s.by === "agent" && s.id.startsWith("inspect:devnet:"));
    if (!devnetInspect) misses.push("no devnet inspect");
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

async function main() {
  const rows: Row[] = [];
  for (const [i, c] of CASES.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    const started = Date.now();
    const run = await runOnboarding({ text: c.text, deps: createServerOnboardingDeps(), model: () => getModel("fast") });
    rows.push({
      name: c.name,
      expected: `${c.kind}${c.network === "devnet" ? "@devnet" : ""}`,
      got: `${run.result?.kind ?? "none"}${run.result?.network === "devnet" ? "@devnet" : ""}`,
      tools: toolList(run),
      calls: run.modelCalls === undefined ? "-" : String(run.modelCalls),
      ms: Date.now() - started,
      misses: check(c, run),
    });
    const last = rows[rows.length - 1];
    console.log(`${last.misses.length ? "FAIL" : "pass"}  ${c.name}  (${(last.ms / 1000).toFixed(1)}s)  summary: ${run.result?.summary ?? "-"}`);
  }

  console.log("");
  console.log(`| ${pad("case", 24)} | ${pad("expected", 22)} | ${pad("got", 22)} | ${pad("tools run (model unless 'checks:')", 58)} | model calls | time  | result |`);
  console.log(`|${"-".repeat(26)}|${"-".repeat(24)}|${"-".repeat(24)}|${"-".repeat(60)}|-------------|-------|--------|`);
  for (const r of rows) {
    const verdict = r.misses.length ? `FAIL: ${r.misses.join(", ")}` : "pass";
    console.log(`| ${pad(r.name, 24)} | ${pad(r.expected, 22)} | ${pad(r.got, 22)} | ${pad(r.tools, 58)} | ${pad(r.calls, 11)} | ${pad((r.ms / 1000).toFixed(1) + "s", 5)} | ${verdict} |`);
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
