/**
 * Real check of vote drafting, through the same code the app uses.
 *
 * Devnet (default): drafts one vote on the demo multisig (DEMO_SQUADS_MULTISIG)
 * with a test reason (permission check, sizing, one create + proposal
 * transaction signed by THRESH_PROPOSER_SECRET), reads it back (status Active,
 * 0 approvals), then tries to approve it with the same key and asserts the
 * program rejects it (Unauthorized, custom error 6004). Each run leaves one
 * Active proposal on the demo multisig and costs the proposer its rent and
 * fees (devnet SOL).
 *
 * Mainnet (--network mainnet), on the real check Squad (MAINNET_CHECK_MULTISIG,
 * watched in the database with its rules), for its stable_share rule (or
 * --rule=<id>), checked now on the app's own sources:
 *   --dry-run  builds the swap vote (Jupiter quote, sizing caps, lookup tables,
 *              size ladder) and simulates the create transaction and the vault's
 *              own message (simulateTransaction). Sends nothing.
 *   --send     sends exactly one real draft through draftVote with the database
 *              store (so the app sees it and never drafts that rule twice), reads
 *              it back (Active, 0 approvals, transaction index +1), and simulates
 *              Thresh's approve (expects 6004). Never sends the approve. Refuses
 *              when the treasury already has a draft that is not failed.
 * Prints signatures and links only: never a key or the RPC URL.
 * Run: pnpm squads:draft-check [--network mainnet --dry-run | --network mainnet --send]
 */
import * as multisig from "@sqds/multisig";
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { config } from "dotenv";

import { ruleSnapshotFrom } from "@/features/rules/application/rule-snapshot";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { needsHistory, parseCheck } from "@/features/rules/domain/check";
import { getCachedSources } from "@/features/treasury/application/server-dashboard";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { brokenRuleInput } from "@/features/vote-drafts/application/broken-rule-source";
import { draftVote, previewDraft, type DraftDeps, type DraftTreasury } from "@/features/vote-drafts/application/draft-vote";
import { holdingsView } from "@/features/vote-drafts/application/holdings-view";
import { readDemoMultisig, readDraftDestination, readProposerSecret } from "@/features/vote-drafts/data/draft-env";
import { createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";
import { SquadDraftRepository, memoryDraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import {
  confirmSignature,
  createDraftSender,
  createSquadsReader,
  draftTransactionSize,
  proposerKeypair,
  simulateDraft,
  simulateVaultMessage,
  type DraftPlan,
  type Simulation,
} from "@/features/vote-drafts/data/squads-chain";
import { formatSol } from "@/features/vote-drafts/domain/draft-size";
import { explorerAddressUrl, explorerTxUrl, isSuggestion, type SwapSummary } from "@/features/vote-drafts/domain/vote-draft";

config({ quiet: true });

/** Squads v4 ErrorCode Unauthorized (generated/errors: 0x1774). */
const UNAUTHORIZED = 6004;
/** The real mainnet Squad for checks (brief, 2026-12-04): 2-of-3 human members, Thresh Initiate-only, vault 0 = 3AKL…3idi. */
const MAINNET_CHECK_MULTISIG = "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);

let rpcUrl = "";
const safe = (text: string) => (rpcUrl ? text.split(rpcUrl).join("<rpc>") : text);

function fail(message: string): never {
  console.error(`FAIL: ${safe(message)}`);
  process.exit(1);
}

async function devnetCheck() {
  const secret = readProposerSecret("devnet");
  if (!secret) fail("THRESH_PROPOSER_SECRET is not set");
  const demo = readDemoMultisig();
  if (!demo) fail("DEMO_SQUADS_MULTISIG is not set to a Solana address");
  rpcUrl = readSolanaRpcUrl("devnet");
  const connection = new Connection(rpcUrl, "confirmed");
  const proposer = proposerKeypair(secret);
  const reader = createSquadsReader(connection);

  console.log("cluster: devnet");
  console.log(`multisig: ${demo}  ${explorerAddressUrl(demo, "devnet")}`);
  console.log(`proposer: ${proposer.publicKey.toBase58()}`);

  // 1. Draft through the app's own use-case (no database: an in-memory store).
  const outcome = await draftVote(
    { reader, sender: createDraftSender(connection, proposer), store: memoryDraftStore(), destination: readDraftDestination() },
    { id: "draft-check", network: "devnet", address: deriveSquadsVault(demo, 0), multisig: demo },
    { ruleId: null, ruleText: "draft-check test reason, not a real rule", now: new Date().toISOString(), shareCap: null },
  );
  if (outcome.status === "refused") fail(`draft refused: ${outcome.reason}`);
  if (isSuggestion(outcome)) fail("Thresh suggested the vote instead of drafting it (devnet never suggests)");
  const { draft } = outcome;
  console.log(`[1 draft: vault transaction + proposal] ${draft.signature}\n    ${draft.explorerUrl}`);
  console.log(`    transaction index ${draft.transactionIndex}; proposal ${draft.proposalPda}  ${explorerAddressUrl(draft.proposalPda, "devnet")}`);
  if (draft.transfer) console.log(`    stand-in transfer: ${formatSol(draft.transfer.lamports)} (${draft.transfer.basis}) to ${draft.transfer.destination}`);
  console.log(`    squads app link: ${draft.squadsUrl ?? "none (no devnet view confirmed; explorer only)"}`);

  // 2. Read it back from chain.
  const proposal = await reader.readProposal(demo, draft.transactionIndex);
  if (!proposal) fail("proposal account not found after the draft");
  console.log(`[2 read back] status ${proposal.status}; approvals ${proposal.approvals} of ${draft.threshold}; rejections ${proposal.rejections}`);
  if (proposal.status !== "Active") fail(`expected status Active, got ${proposal.status}`);
  if (proposal.approvals !== 0) fail(`expected 0 approvals, got ${proposal.approvals}`);

  // 3. The proposer tries to approve its own draft: the program must reject it.
  // skipPreflight so the failing transaction lands with a signature to show.
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const approve = new VersionedTransaction(
    new TransactionMessage({
      payerKey: proposer.publicKey,
      recentBlockhash: blockhash,
      instructions: [multisig.instructions.proposalApprove({ multisigPda: new PublicKey(demo), transactionIndex: BigInt(draft.transactionIndex), member: proposer.publicKey })],
    }).compileToV0Message(),
  );
  approve.sign([proposer]);
  const approveSig = await connection.sendTransaction(approve, { skipPreflight: true });
  let custom: number | undefined;
  try {
    await confirmSignature(connection, approveSig);
    fail(`the proposer's approval succeeded: ${explorerTxUrl(approveSig, "devnet")}`);
  } catch (error) {
    const match = /"Custom":(\d+)/.exec(error instanceof Error ? error.message : "");
    custom = match ? Number(match[1]) : undefined;
  }
  console.log(`[3 proposer approve REJECTED] ${approveSig}\n    ${explorerTxUrl(approveSig, "devnet")}`);
  if (custom !== UNAUTHORIZED) fail(`expected custom error ${UNAUTHORIZED} (Unauthorized), got ${custom ?? "another error"}`);
  console.log(`    custom error ${UNAUTHORIZED} = Unauthorized: the proposer has no Vote permission`);

  const after = await reader.readProposal(demo, draft.transactionIndex);
  if (!after || after.approvals !== 0) fail("the proposal gained an approval");
  console.log(`[4 read back] status ${after.status}; approvals ${after.approvals} of ${draft.threshold}`);
  console.log("PASS");
}


/** A custom program error code in a simulation or confirmation error, if any. */
const customCode = (text: string | null | undefined) => {
  const match = /"Custom":(\d+)/.exec(text ?? "");
  return match ? Number(match[1]) : undefined;
};

function printSimulation(label: string, sim: Simulation) {
  console.log(`    ${label}: ${sim.ok ? "ok" : `error ${sim.error}`}; compute units ${sim.unitsConsumed ?? "?"}`);
  if (!sim.ok) for (const line of sim.logs.slice(-6)) console.log(`      ${line}`);
}

function printPlan(plan: DraftPlan, swap: SwapSummary | null, memo: string | null) {
  console.log(`    action: ${plan.action.kind}${plan.action.kind === "swap" ? ` (${plan.action.instructions.length} instructions, ${plan.action.lookupTables.length} lookup tables)` : ""}`);
  if (swap) {
    console.log(`    swap: sell ${swap.sell} for ~${swap.receive} (at least ${swap.minimumReceive}); slippage ${swap.slippageBps} bps; price impact ${swap.priceImpactPct.toFixed(4)}%${swap.capped ? "; capped at 90% of the position" : ""}`);
    console.log(`    quoted at ${new Date(swap.quotedAt).toISOString()}`);
    if (swap.projected) console.log(`    rule reading once executed: ${swap.projected.quoted.toFixed(2)}% at the quoted output, ${swap.projected.minimum.toFixed(2)}% at the slippage limit`);
  }
  console.log(`    memo: ${memo}`);
  const size = draftTransactionSize(plan);
  console.log(`    message size: ${plan.buffered ? `buffer needed (one create transaction would be ${Number.isFinite(size) ? `${size} bytes` : "unserializable"})` : `one create transaction, ${size} of 1232 bytes`}`);
}

async function simulateApprove(connection: Connection, proposer: Keypair, multisigAddress: string, transactionIndex: number): Promise<number | undefined> {
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const approve = new VersionedTransaction(
    new TransactionMessage({
      payerKey: proposer.publicKey,
      recentBlockhash: blockhash,
      instructions: [multisig.instructions.proposalApprove({ multisigPda: new PublicKey(multisigAddress), transactionIndex: BigInt(transactionIndex), member: proposer.publicKey })],
    }).compileToV0Message(),
  );
  approve.sign([proposer]);
  // Simulation only: this transaction is never sent.
  const { value } = await connection.simulateTransaction(approve, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  return customCode(value.err ? JSON.stringify(value.err) : null);
}

async function mainnetCheck(mode: "dry-run" | "send") {
  const secret = readProposerSecret("mainnet");
  if (!secret) fail("THRESH_MAINNET_PROPOSER_SECRET is not set");
  rpcUrl = readSolanaRpcUrl("mainnet");
  const connection = new Connection(rpcUrl, "confirmed");
  const proposer = proposerKeypair(secret);
  const reader = createSquadsReader(connection);
  const vault = deriveSquadsVault(MAINNET_CHECK_MULTISIG, 0);

  console.log(`cluster: mainnet (${mode})`);
  console.log(`multisig: ${MAINNET_CHECK_MULTISIG}  ${explorerAddressUrl(MAINNET_CHECK_MULTISIG, "mainnet")}`);
  console.log(`vault 0: ${vault}  https://app.squads.so/squads/${vault}/transactions`);
  console.log(`proposer: ${proposer.publicKey.toBase58()} holds ${formatSol(await reader.lamports(proposer.publicKey.toBase58()))}`);

  const db = createServerDb();
  const watched = await new TreasuryRepository(db).get(vault, "mainnet");
  if (!watched || watched.multisigAddress !== MAINNET_CHECK_MULTISIG) fail("the check Squad's vault is not watched on mainnet in this database");
  const rules = await new RuleRepository(db).listByTreasury(watched.id);
  const ruleId = option("rule");
  const rule = ruleId
    ? rules.find((r) => r.id === ruleId)
    : rules.find((r) => {
        const parsed = parseCheck(r.check);
        return parsed.ok && parsed.check.terms.some((t) => t.type === "metric" && t.signal === "stable_share");
      });
  if (!rule) fail(ruleId ? `no rule ${ruleId} on the check Squad` : "the check Squad has no stable_share rule");
  const parsed = parseCheck(rule.check);
  const sources = getCachedSources(watched.address, "mainnet");
  const input = brokenRuleInput(rule, await ruleSnapshotFrom(sources, { needsHistory: parsed.ok && needsHistory(parsed.check) }));
  if (!input.ok) fail(`rule "${rule.text}": ${input.reason}`);
  console.log(`rule: "${rule.text}" (${rule.id}) broke: ${input.input.now}`);
  const holdings = holdingsView(await sources.holdings, "mainnet");

  const store = new SquadDraftRepository(db);
  const deps: DraftDeps = {
    reader,
    sender: createDraftSender(connection, proposer, { network: "mainnet" }),
    store,
    destination: readDraftDestination(),
    jupiter: createJupiterClient({ fetch }),
    simulateVault: (plan) => simulateVaultMessage(connection, plan, proposer.publicKey),
  };
  const treasury: DraftTreasury = { id: watched.id, network: "mainnet", address: watched.address, multisig: MAINNET_CHECK_MULTISIG };
  const stateBefore = await reader.readMultisig(MAINNET_CHECK_MULTISIG);
  if (!stateBefore) fail("no Squads v4 multisig at the check address");
  console.log(`transaction index now: ${stateBefore.transactionIndex}; threshold ${stateBefore.threshold}`);

  if (mode === "dry-run") {
    const preview = await previewDraft(deps, treasury, input.input, holdings);
    if (preview.status === "refused") fail(`draft refused: ${preview.reason}`);
    console.log(`[1 build] vote #${preview.plan.transactionIndex} on the check Squad`);
    printPlan(preview.plan, preview.details.swap, preview.details.memo);
    const sims = await simulateDraft(connection, proposer.publicKey, preview.plan);
    console.log(`[2 simulate, nothing sent]`);
    printSimulation(preview.plan.buffered ? "first buffer transaction" : "create transaction (vault transaction + proposal)", sims.create);
    if (sims.vault) printSimulation("vault message as members would execute it (vault signs; Thresh pays the fee)", sims.vault);
    else console.log("    vault message: too big to simulate as one transaction (buffered); its execute transaction was checked against Solana's limits");
    if (!sims.create.ok) fail("the create transaction does not simulate");
    if (sims.vault && !sims.vault.ok) fail("the vault's own message does not simulate: the swap could not execute as built");
    console.log("    approve by Thresh: not simulated in a dry run (no proposal exists yet; --send simulates it after the draft)");
    console.log("PASS (dry run: nothing was sent)");
    return;
  }

  // --send: exactly one draft, ever, for this treasury.
  const earlier = (await store.listByTreasury(watched.id)).filter((r) => r.status !== "failed");
  if (earlier.length > 0) fail(`the check Squad already has a draft (${earlier.map((r) => `#${r.transactionIndex} ${r.status}`).join(", ")}): not sending another`);
  // A "failed" row is not proof nothing landed: refuse if any vault transaction on chain was created by Thresh.
  for (let index = 1; index <= stateBefore.transactionIndex; index++) {
    if ((await reader.transactionCreator(MAINNET_CHECK_MULTISIG, index)) === proposer.publicKey.toBase58()) fail(`vault transaction #${index} on the check Squad was created by Thresh: not sending another`);
  }
  const outcome = await draftVote(deps, treasury, input.input, holdings);
  if (outcome.status === "refused") fail(`draft refused: ${outcome.reason}`);
  if (isSuggestion(outcome)) fail(`Thresh can't create the vote itself here, so it suggested one (${outcome.suggestion.path}): not sending`);
  if (outcome.status === "already_open") fail(`an open vote already exists: #${outcome.draft.transactionIndex}`);
  const { draft } = outcome;
  console.log(`[1 draft: vault transaction + proposal] ${draft.signature}\n    ${draft.explorerUrl}`);
  console.log(`    transaction index ${draft.transactionIndex}; proposal ${draft.proposalPda}  ${explorerAddressUrl(draft.proposalPda, "mainnet")}`);
  console.log(`    squads app link: ${draft.squadsUrl}`);
  if (draft.swap) console.log(`    swap: sell ${draft.swap.sell} for ~${draft.swap.receive} (at least ${draft.swap.minimumReceive}); ${draft.swap.sizing}`);
  console.log(`    memo: ${draft.memo}`);

  const proposal = await reader.readProposal(MAINNET_CHECK_MULTISIG, draft.transactionIndex);
  if (!proposal) fail("proposal account not found after the draft");
  const stateAfter = await reader.readMultisig(MAINNET_CHECK_MULTISIG);
  console.log(`[2 read back] status ${proposal.status}; approvals ${proposal.approvals} of ${draft.threshold}; transaction index ${stateBefore.transactionIndex} -> ${stateAfter?.transactionIndex}`);
  if (proposal.status !== "Active") fail(`expected status Active, got ${proposal.status}`);
  if (proposal.approvals !== 0) fail(`expected 0 approvals, got ${proposal.approvals}`);
  if (stateAfter?.transactionIndex !== stateBefore.transactionIndex + 1) fail("the transaction index did not move by exactly one");
  const memo = await reader.vaultMemo(MAINNET_CHECK_MULTISIG, draft.transactionIndex);
  console.log(`    memo on chain: ${memo}`);
  console.log(`    proposer now holds ${formatSol(await reader.lamports(proposer.publicKey.toBase58()))}`);

  const code = await simulateApprove(connection, proposer, MAINNET_CHECK_MULTISIG, draft.transactionIndex);
  console.log(`[3 approve by Thresh, simulated only, not sent] custom error ${code ?? "none"}`);
  if (code !== UNAUTHORIZED) fail(`expected custom error ${UNAUTHORIZED} (Unauthorized), got ${code ?? "no error"}`);
  console.log(`    custom error ${UNAUTHORIZED} = Unauthorized: Thresh's mainnet key has no Vote permission`);
  console.log("PASS");
}

async function main() {
  const network = option("network") ?? "devnet";
  if (network === "devnet") return devnetCheck();
  if (network !== "mainnet") fail(`unknown network ${network}`);
  if (flag("dry-run") === flag("send")) fail("on mainnet, pass exactly one of --dry-run or --send");
  return mainnetCheck(flag("dry-run") ? "dry-run" : "send");
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? `${error.name}: ${error.message}` : "unknown error");
});
