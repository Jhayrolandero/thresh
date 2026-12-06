/**
 * Mainnet check of a member-created proposal (Level 1), through the same code the app uses. Simulates only:
 * nothing is signed or sent (the chain's send and confirm throw here).
 *
 * For a Squads multisig and a member wallet: reads the multisig (the member must have Propose), makes an in-memory
 * suggestion to sell a little of the vault's SOL for USDC (or --sell=<mint> --amount=<raw>), then runs prepareCreate:
 * a fresh Jupiter quote and route down the ladder, the vault's message simulated with the member paying, the create
 * transaction (member as creator and rent payer, next transaction index) built and simulated with sigVerify off.
 * Prints the transaction's bytes against the limit, its compute units and what the member would pay. Never a key or
 * the RPC URL.
 * Run: pnpm member:propose-check --multisig=<address> --member=<address> [--sell=<mint> --amount=<raw>]
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { config } from "dotenv";

import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";
import { prepareCreate } from "@/features/vote-drafts/application/create-proposal";
import { serverCreateChain } from "@/features/vote-drafts/application/server-create-proposals";
import { memoryDraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import { MAX_TRANSACTION_BYTES } from "@/features/vote-drafts/data/squads-chain";
import { formatSol } from "@/features/vote-drafts/domain/draft-size";
import { createRight, CREATE_HEADROOM_BYTES } from "@/features/vote-drafts/domain/vote-suggestion";
import { USDC } from "@/features/vote-drafts/domain/swap-plan";

config({ path: process.env.ENV_FILE, quiet: true });
// A provider RPC when one is configured (the key stays in the env: never printed).
if (!process.env.SOLANA_RPC_URL && process.env.HELIUS_API_KEY) process.env.SOLANA_RPC_URL = `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? null;

async function main() {
  const multisig = arg("multisig");
  const member = arg("member");
  if (!multisig || !member) throw new Error("usage: --multisig=<address> --member=<address>");
  const connection = new Connection(readSolanaRpcUrl("mainnet"), "confirmed");
  const chain = serverCreateChain("mainnet");
  // Simulate only: this check never sends.
  const neverSend = { ...chain, send: async () => Promise.reject(new Error("member-propose-check never sends")), confirm: async () => Promise.reject(new Error("never sends")) };

  const state = await chain.reader.readMultisig(multisig);
  if (!state) throw new Error("no Squads v4 multisig at that address on mainnet");
  const right = createRight(member, state.members);
  console.log(`multisig ${multisig}: threshold ${state.threshold}, ${state.members.length} members, transaction index ${state.transactionIndex}`);
  console.log(`member ${member}: ${right.allowed ? "may create (Propose)" : right.reason}`);
  if (!right.allowed) process.exit(1);

  const vault = deriveSquadsVault(multisig, 0);
  const sellMint = arg("sell") ?? NATIVE_SOL_ADDRESS;
  const held = await chain.reader.tokenBalance(vault, sellMint);
  const amount = arg("amount") ? BigInt(arg("amount") as string) : held / BigInt(20);
  console.log(`vault ${vault}: holds ${held} raw of ${sellMint}; suggesting a sale of ${amount} raw for USDC`);
  console.log(`member balance: ${formatSol(await connection.getBalance(new PublicKey(member)))}`);

  const store = memoryDraftStore();
  const isSol = sellMint === NATIVE_SOL_ADDRESS;
  const row = await store.suggest({
    treasuryId: "check",
    ruleId: "check-rule",
    multisig,
    suggestion: {
      ruleText: "member-propose-check (simulation only)",
      now: "check",
      sell: { mint: sellMint, symbol: isSol ? "SOL" : "TOKEN", decimals: isSol ? 9 : 6, amountRaw: amount.toString() },
      buy: { mint: USDC.mint, symbol: USDC.symbol, decimals: USDC.decimals, amountRaw: "0" },
      memo: "check",
      quotedAt: Date.now(),
    },
  });
  if (!row) throw new Error("could not make the in-memory suggestion");
  const result = await prepareCreate({ store, chain: () => neverSend, now: Date.now }, row.id, member);
  if (!result.ok) {
    console.log(`prepare refused: ${result.error}`);
    process.exit(1);
  }
  const p = result.data;
  console.log(p.summary);
  console.log(p.does);
  console.log(`create transaction: ${p.bytes} bytes (limit ${MAX_TRANSACTION_BYTES - CREATE_HEADROOM_BYTES} = ${MAX_TRANSACTION_BYTES} - ${CREATE_HEADROOM_BYTES} headroom)`);
  console.log(`simulated (sigVerify off, nothing sent): ${p.simulation.ok ? "ok" : `failed ${p.simulation.error}`} · ${p.simulation.unitsConsumed ?? "?"} compute units`);
  console.log(p.cost ?? "cost: not measured");
  // Cross-check: the member's own balance after simulating the exact transaction prepared (with its fee, if the node deducts it there).
  const before = await connection.getBalance(new PublicKey(member));
  const { value } = await connection.simulateTransaction(chain.decode(p.transaction), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "base64", addresses: [member] } });
  const after = value.accounts?.[0]?.lamports;
  console.log(`cross-check: the member's simulated balance drops by ${after === undefined ? "?" : formatSol(before - after)} (${value.err ? "simulation failed" : "simulation ok"}, ${value.unitsConsumed ?? "?"} units with the measured limit)`);
  if (!p.simulation.ok) console.log(p.simulation.logs.join("\n"));
}

main().catch((error) => {
  console.error("member-propose-check failed:", error instanceof Error ? error.message.replace(/api-key=[^&\s"]+/g, "api-key=***") : "unknown");
  process.exit(1);
});
