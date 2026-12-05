/**
 * Creates, once, the devnet test Squad the e2e checks log in to (pnpm e2e:squad-setup).
 *
 * - The e2e member keypair lives in .keys/e2e-member.json (gitignored, 0600): made here if missing.
 * - The Squad (Squads v4, devnet): one member (that keypair, all permissions), threshold 1,
 *   no config authority, no rent collector. Thresh's devnet proposer (THRESH_PROPOSER_SECRET)
 *   pays the rent and fees in devnet SOL and is not a member.
 * - Its address goes into .env as E2E_SQUAD_MULTISIG.
 *
 * - Then it makes the vault traceable the way the dashboard traces a pasted vault (its recent Squads
 *   transactions): it funds the vault with 0.002 devnet SOL and runs one vault transaction through
 *   Squads (create, propose, approve, execute: the vault sends 1,000 lamports back to the payer).
 *   The member pays nothing: the payer covers fees and rent.
 * Idempotent: an existing Squad with the member is kept, and a vault whose transactions already show
 * its multisig is left alone.
 * Prints addresses and signatures only: never a key or the RPC URL.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import * as multisig from "@sqds/multisig";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage, sendAndConfirmTransaction } from "@solana/web3.js";
import { config } from "dotenv";

import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import { readProposerSecret } from "@/features/vote-drafts/data/draft-env";
import { createServerSolanaRpc } from "@/features/treasury/data/solana/server-rpc";
import { squadsActivity } from "@/features/treasury/data/solana/squads-activity";

config({ quiet: true });

const ENV_PATH = resolve(".env");
const E2E_MEMBER_KEY_PATH = resolve(".keys/e2e-member.json");

function loadOrCreateMember(): Keypair {
  if (existsSync(E2E_MEMBER_KEY_PATH)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(E2E_MEMBER_KEY_PATH, "utf8")) as number[]));
  }
  const member = Keypair.generate();
  mkdirSync(dirname(E2E_MEMBER_KEY_PATH), { recursive: true });
  writeFileSync(E2E_MEMBER_KEY_PATH, JSON.stringify(Array.from(member.secretKey)), { mode: 0o600 });
  chmodSync(E2E_MEMBER_KEY_PATH, 0o600);
  console.log("made the e2e member keypair:", member.publicKey.toBase58());
  return member;
}

async function hasMember(connection: Connection, address: string, member: PublicKey): Promise<boolean> {
  try {
    const account = await multisig.accounts.Multisig.fromAccountAddress(connection, new PublicKey(address));
    return account.members.some((m) => m.key.equals(member));
  } catch {
    return false;
  }
}

function writeEnvValue(name: string, value: string) {
  const text = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "";
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  const next = pattern.test(text) ? text.replace(pattern, () => line) : `${text}${text.endsWith("\n") || text === "" ? "" : "\n"}${line}\n`;
  writeFileSync(ENV_PATH, next);
}

async function main() {
  const connection = new Connection(readSolanaRpcUrl("devnet"), "confirmed");
  const member = loadOrCreateMember();

  const secret = readProposerSecret("devnet");
  if (!secret) throw new Error("THRESH_PROPOSER_SECRET is not set: it pays for the devnet Squad");
  const payer = Keypair.fromSecretKey(secret);

  const existing = process.env.E2E_SQUAD_MULTISIG?.trim();
  if (existing && (await hasMember(connection, existing, member.publicKey))) {
    console.log("E2E_SQUAD_MULTISIG is already a devnet Squad with the e2e member:", existing);
    await makeTraceable(connection, payer, member, new PublicKey(existing));
    return;
  }

  const balance = await connection.getBalance(payer.publicKey);
  console.log("payer balance (devnet SOL):", balance / 1e9);

  const createKey = Keypair.generate();
  const [multisigPda] = multisig.getMultisigPda({ createKey: createKey.publicKey });
  const [programConfigPda] = multisig.getProgramConfigPda({});
  const programConfig = await multisig.accounts.ProgramConfig.fromAccountAddress(connection, programConfigPda);

  const signature = await multisig.rpc.multisigCreateV2({
    connection,
    treasury: programConfig.treasury,
    createKey,
    creator: payer,
    multisigPda,
    configAuthority: null,
    threshold: 1,
    members: [{ key: member.publicKey, permissions: multisig.types.Permissions.all() }],
    timeLock: 0,
    rentCollector: null,
    sendOptions: { skipPreflight: false },
  });
  const latest = await connection.getLatestBlockhash();
  await connection.confirmTransaction({ signature, ...latest }, "confirmed");

  const address = multisigPda.toBase58();
  if (!(await hasMember(connection, address, member.publicKey))) throw new Error(`created ${address} but cannot read the member back`);
  writeEnvValue("E2E_SQUAD_MULTISIG", address);
  console.log("created the e2e Squad:", address);
  console.log("member:", member.publicKey.toBase58());
  console.log("signature:", signature, `https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  await makeTraceable(connection, payer, member, multisigPda);
}

/**
 * One executed vault transaction, so the vault's own history names its multisig (skipped when it
 * already does). Resumes a run that stopped part way (a vault transaction with no executed proposal).
 */
async function makeTraceable(connection: Connection, payer: Keypair, member: Keypair, multisigPda: PublicKey) {
  const [vault] = multisig.getVaultPda({ multisigPda, index: 0 });
  const traced = await squadsActivity(createServerSolanaRpc("devnet"), "devnet", vault.toBase58()).catch(() => null);
  if (traced?.vaultOf?.multisig === multisigPda.toBase58()) {
    console.log("the vault's transactions already name its multisig:", vault.toBase58());
    return;
  }
  // The vault sends a little back; the member signs Squads instructions and pays their rent (the program charges the creator).
  await topUp(connection, payer, vault, 2_000_000);
  await topUp(connection, payer, member.publicKey, 10_000_000);

  const confirm = async (step: string, signature: Promise<string>) => {
    const sig = await signature;
    const latest = await connection.getLatestBlockhash();
    await connection.confirmTransaction({ signature: sig, ...latest }, "confirmed");
    console.log(`${step}: ${sig}`);
  };
  const proposalOf = async (transactionIndex: bigint) => {
    const [pda] = multisig.getProposalPda({ multisigPda, transactionIndex });
    return multisig.accounts.Proposal.fromAccountAddress(connection, pda).catch(() => null);
  };

  const account = await multisig.accounts.Multisig.fromAccountAddress(connection, multisigPda);
  let transactionIndex = BigInt(account.transactionIndex.toString());
  const [lastTransaction] = multisig.getTransactionPda({ multisigPda, index: transactionIndex });
  const resumable = transactionIndex > BigInt(0) && (await connection.getAccountInfo(lastTransaction)) !== null && (await proposalOf(transactionIndex))?.status.__kind !== "Executed";
  if (!resumable) {
    transactionIndex += BigInt(1);
    const message = new TransactionMessage({
      payerKey: vault,
      recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
      instructions: [SystemProgram.transfer({ fromPubkey: vault, toPubkey: payer.publicKey, lamports: 1_000 })],
    });
    await confirm(
      "vault transaction",
      multisig.rpc.vaultTransactionCreate({ connection, feePayer: payer, multisigPda, transactionIndex, creator: member.publicKey, vaultIndex: 0, ephemeralSigners: 0, transactionMessage: message, signers: [member] }),
    );
  }
  if (!(await proposalOf(transactionIndex))) await confirm("proposal", multisig.rpc.proposalCreate({ connection, feePayer: payer, creator: member, multisigPda, transactionIndex }));
  if ((await proposalOf(transactionIndex))?.status.__kind === "Active") await confirm("approve", multisig.rpc.proposalApprove({ connection, feePayer: payer, member, multisigPda, transactionIndex }));
  await confirm("execute", multisig.rpc.vaultTransactionExecute({ connection, feePayer: payer, multisigPda, transactionIndex, member: member.publicKey, signers: [member] }));
  console.log("the vault is now traceable to its multisig:", vault.toBase58());
}

async function topUp(connection: Connection, payer: Keypair, to: PublicKey, lamports: number) {
  if ((await connection.getBalance(to)) >= lamports) return;
  await sendAndConfirmTransaction(connection, new Transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to, lamports })), [payer]);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
