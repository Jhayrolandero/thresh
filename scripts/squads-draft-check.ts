/**
 * Real devnet check of vote drafting: drafts one vote on the demo multisig
 * (DEMO_SQUADS_MULTISIG) with a test reason, through the same code the app
 * uses (permission check, sizing, one create + proposal transaction signed by
 * THRESH_PROPOSER_SECRET), reads it back (status Active, 0 approvals), then
 * tries to approve it with the same key and asserts the program rejects it
 * (Unauthorized, custom error 6004). Prints signatures and explorer links
 * only: never the key or the RPC URL. Each run leaves one Active proposal on
 * the demo multisig and costs the proposer its rent and fees (devnet SOL).
 * Run: pnpm squads:draft-check
 */
import * as multisig from "@sqds/multisig";
import { Connection, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { config } from "dotenv";

import { draftVote } from "@/features/vote-drafts/application/draft-vote";
import { readDemoMultisig, readDraftDestination, readProposerSecret } from "@/features/vote-drafts/data/draft-env";
import { memoryDraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import { confirmSignature, createDraftSender, createSquadsReader, proposerKeypair } from "@/features/vote-drafts/data/squads-chain";
import { formatSol } from "@/features/vote-drafts/domain/draft-size";
import { explorerAddressUrl, explorerTxUrl } from "@/features/vote-drafts/domain/vote-draft";
import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";

config({ quiet: true });

/** Squads v4 ErrorCode Unauthorized (generated/errors: 0x1774). */
const UNAUTHORIZED = 6004;

let rpcUrl = "";
const safe = (text: string) => (rpcUrl ? text.split(rpcUrl).join("<rpc>") : text);

function fail(message: string): never {
  console.error(`FAIL: ${safe(message)}`);
  process.exit(1);
}

async function main() {
  const secret = readProposerSecret();
  if (!secret) fail("THRESH_PROPOSER_SECRET is not set");
  const demo = readDemoMultisig();
  if (!demo) fail("DEMO_SQUADS_MULTISIG is not set to a Solana address");
  rpcUrl = readSolanaRpcUrl("devnet");
  const connection = new Connection(rpcUrl, "confirmed");
  const proposer = proposerKeypair(secret);
  const reader = createSquadsReader(connection);

  console.log("cluster: devnet");
  console.log(`multisig: ${demo}  ${explorerAddressUrl(demo)}`);
  console.log(`proposer: ${proposer.publicKey.toBase58()}`);

  // 1. Draft through the app's own use-case (no database: an in-memory store).
  const outcome = await draftVote(
    { reader, sender: createDraftSender(connection, proposer), store: memoryDraftStore(), destination: readDraftDestination() },
    { id: "draft-check", network: "devnet", address: deriveSquadsVault(demo, 0), multisig: demo },
    { ruleId: null, ruleText: "draft-check test reason, not a real rule", now: new Date().toISOString(), shareCap: null },
  );
  if (outcome.status === "refused") fail(`draft refused: ${outcome.reason}`);
  const { draft } = outcome;
  console.log(`[1 draft: vault transaction + proposal] ${draft.signature}\n    ${draft.explorerUrl}`);
  console.log(`    transaction index ${draft.transactionIndex}; proposal ${draft.proposalPda}  ${explorerAddressUrl(draft.proposalPda)}`);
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
    fail(`the proposer's approval succeeded: ${explorerTxUrl(approveSig)}`);
  } catch (error) {
    const match = /"Custom":(\d+)/.exec(error instanceof Error ? error.message : "");
    custom = match ? Number(match[1]) : undefined;
  }
  console.log(`[3 proposer approve REJECTED] ${approveSig}\n    ${explorerTxUrl(approveSig)}`);
  if (custom !== UNAUTHORIZED) fail(`expected custom error ${UNAUTHORIZED} (Unauthorized), got ${custom ?? "another error"}`);
  console.log(`    custom error ${UNAUTHORIZED} = Unauthorized: the proposer has no Vote permission`);

  const after = await reader.readProposal(demo, draft.transactionIndex);
  if (!after || after.approvals !== 0) fail("the proposal gained an approval");
  console.log(`[4 read back] status ${after.status}; approvals ${after.approvals} of ${draft.threshold}`);
  console.log("PASS");
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? `${error.name}: ${error.message}` : "unknown error");
});
