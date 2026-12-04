import * as multisig from "@sqds/multisig";
import { Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";

import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisigState, type DecodedMultisigState } from "@/features/treasury/data/solana/squads";

import { DraftTransactionError } from "./draft-errors";
import { PROPOSAL_STATUSES, type ProposalState, type ProposalStatus } from "../domain/vote-draft";

/** SPL Memo v2. */
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** Solana's packet limit for one transaction. */
export const MAX_TRANSACTION_BYTES = 1232;

/** What drafting reads from chain. */
export type SquadsReader = {
  /** null when there is no Squads v4 multisig at the address. */
  readMultisig(address: string): Promise<DecodedMultisigState | null>;
  vaultLamports(vault: string): Promise<number>;
  /** null when the proposal account does not exist. */
  readProposal(multisig: string, transactionIndex: number): Promise<ProposalState | null>;
  /** Who created the vault transaction at this index; null when there is none. */
  transactionCreator(multisig: string, transactionIndex: number): Promise<string | null>;
};

export type DraftPlan = {
  multisig: string;
  transactionIndex: number;
  vaultIndex: number;
  destination: string;
  lamports: number;
  memo: string;
};

/** Sends a draft as the proposer. */
export type DraftSender = {
  /** The proposer's public key (base58). */
  proposer: string;
  /** Sends (preflight on) and returns at once; throws DraftTransactionError("failed") when refused at send. */
  send(plan: DraftPlan): Promise<{ signature: string }>;
  /** Waits for confirmation; throws DraftTransactionError with outcome "failed" or "unknown". */
  confirm(signature: string): Promise<void>;
};

export const vaultAddress = (multisigAddress: string, index = 0) =>
  multisig.getVaultPda({ multisigPda: new PublicKey(multisigAddress), index })[0].toBase58();

export const proposalAddress = (multisigAddress: string, transactionIndex: number) =>
  multisig.getProposalPda({ multisigPda: new PublicKey(multisigAddress), transactionIndex: BigInt(transactionIndex) })[0].toBase58();

export function createSquadsReader(connection: Connection): SquadsReader {
  return {
    async readMultisig(address) {
      const info = await connection.getAccountInfo(new PublicKey(address));
      if (!info || info.owner.toBase58() !== SQUADS_V4_PROGRAM_ID) return null;
      return decodeSquadsMultisigState(new Uint8Array(info.data));
    },
    vaultLamports: (vault) => connection.getBalance(new PublicKey(vault)),
    async readProposal(multisigAddress, transactionIndex) {
      const info = await connection.getAccountInfo(new PublicKey(proposalAddress(multisigAddress, transactionIndex)));
      if (!info || info.owner.toBase58() !== SQUADS_V4_PROGRAM_ID) return null;
      const [proposal] = multisig.accounts.Proposal.fromAccountInfo(info);
      return { status: proposalStatus(proposal.status.__kind), approvals: proposal.approved.length, rejections: proposal.rejected.length };
    },
    async transactionCreator(multisigAddress, transactionIndex) {
      const [address] = multisig.getTransactionPda({ multisigPda: new PublicKey(multisigAddress), index: BigInt(transactionIndex) });
      const info = await connection.getAccountInfo(address);
      if (!info || info.owner.toBase58() !== SQUADS_V4_PROGRAM_ID) return null;
      const [transaction] = multisig.accounts.VaultTransaction.fromAccountInfo(info);
      return transaction.creator.toBase58();
    },
  };
}

function proposalStatus(kind: string): ProposalStatus {
  const found = PROPOSAL_STATUSES.find((s) => s === kind);
  if (!found) throw new Error(`unknown proposal status ${kind}`);
  return found;
}

/**
 * The vault transaction (a SOL transfer out of the vault plus a Memo with the
 * reason) and its proposal, created together in one transaction the proposer
 * signs and pays for (fees and rent). draft: false, so members can vote at
 * once. Pure: no network.
 */
export function buildDraftTransaction(plan: DraftPlan, proposer: PublicKey, blockhash: string): VersionedTransaction {
  const multisigPda = new PublicKey(plan.multisig);
  const transactionIndex = BigInt(plan.transactionIndex);
  const [vault] = multisig.getVaultPda({ multisigPda, index: plan.vaultIndex });
  const inner = new TransactionMessage({
    payerKey: vault,
    recentBlockhash: blockhash,
    instructions: [
      SystemProgram.transfer({ fromPubkey: vault, toPubkey: new PublicKey(plan.destination), lamports: plan.lamports }),
      new TransactionInstruction({ programId: new PublicKey(MEMO_PROGRAM_ID), keys: [], data: Buffer.from(plan.memo, "utf8") }),
    ],
  });
  const message = new TransactionMessage({
    payerKey: proposer,
    recentBlockhash: blockhash,
    instructions: [
      multisig.instructions.vaultTransactionCreate({
        multisigPda,
        transactionIndex,
        creator: proposer,
        rentPayer: proposer,
        vaultIndex: plan.vaultIndex,
        ephemeralSigners: 0,
        transactionMessage: inner,
      }),
      multisig.instructions.proposalCreate({ multisigPda, transactionIndex, creator: proposer, rentPayer: proposer, isDraft: false }),
    ],
  }).compileToV0Message();
  return new VersionedTransaction(message);
}

export type ConfirmOptions = { attempts?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void> };

/**
 * The SDK's send helpers do not confirm, so this polls the signature status.
 * Throws when the transaction failed on chain or did not confirm in time.
 */
export async function confirmSignature(connection: Connection, signature: string, options: ConfirmOptions = {}) {
  const { attempts = 40, intervalMs = 750, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = options;
  for (let i = 0; i < attempts; i++) {
    const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
    const status = value[0];
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
      if (status.err) throw new DraftTransactionError(`transaction failed on chain: ${JSON.stringify(status.err)}`, signature, "failed");
      return status;
    }
    await sleep(intervalMs);
  }
  throw new DraftTransactionError("sent, but not confirmed yet. It is tracked: check the Rules tab again in a minute.", signature, "unknown");
}

export function createDraftSender(connection: Connection, proposer: Keypair, confirm: ConfirmOptions = {}): DraftSender {
  return {
    proposer: proposer.publicKey.toBase58(),
    async send(plan) {
      let blockhash: string;
      try {
        ({ blockhash } = await connection.getLatestBlockhash("confirmed"));
      } catch {
        // Nothing was sent: a definite failure (the message carries no RPC details).
        throw new DraftTransactionError("couldn't reach devnet to send the draft", null, "failed");
      }
      const tx = buildDraftTransaction(plan, proposer.publicKey, blockhash);
      tx.sign([proposer]);
      let signature: string;
      try {
        // Preflight on: a refused draft (e.g. a permission error) fails here and costs nothing.
        signature = await connection.sendTransaction(tx, { preflightCommitment: "confirmed" });
      } catch (error) {
        throw new DraftTransactionError(`send failed: ${programLogs(error)}`, null, "failed");
      }
      return { signature };
    },
    async confirm(signature) {
      await confirmSignature(connection, signature, confirm);
    },
  };
}

/** The program's own error lines from a failed send (simulation logs), or the error's name. */
function programLogs(error: unknown): string {
  const logs = (error as { logs?: unknown }).logs;
  if (Array.isArray(logs)) {
    const lines = logs.filter((l): l is string => typeof l === "string" && /Error|failed/i.test(l));
    if (lines.length > 0) return lines.slice(-3).join(" | ");
  }
  return error instanceof Error ? error.name : "unknown error";
}

/** The proposer's keypair from its secret bytes (see draft-env.ts: never log either). */
export const proposerKeypair = (secret: Uint8Array) => Keypair.fromSecretKey(secret);

export { DraftTransactionError };
