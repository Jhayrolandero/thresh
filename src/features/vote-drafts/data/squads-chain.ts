import { createHash } from "node:crypto";

import * as multisig from "@sqds/multisig";
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisigState, type DecodedMultisigState } from "@/features/treasury/data/solana/squads";

import { DraftTransactionError } from "./draft-errors";
import type { JupiterInstruction } from "./jupiter-client";
import { PROPOSAL_STATUSES, type ProposalState, type ProposalStatus } from "../domain/vote-draft";

/** SPL Memo v2. */
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** Solana's packet limit for one transaction. */
export const MAX_TRANSACTION_BYTES = 1232;

/** An address lookup table as plain data: its address and the addresses it holds, in order. */
export type LookupTable = { key: string; addresses: string[] };

/** What a vault transaction does when executed: the devnet stand-in transfer, a Jupiter swap inside the vault, or nothing (memo only). */
export type VaultAction =
  | { kind: "transfer"; destination: string; lamports: number }
  | { kind: "swap"; instructions: JupiterInstruction[]; lookupTables: LookupTable[] }
  | { kind: "memo" };

export type DraftPlan = {
  multisig: string;
  transactionIndex: number;
  vaultIndex: number;
  /** Written into the vault transaction as a Memo instruction (after the action). */
  memo: string;
  action: VaultAction;
  /** The message is too big for one create transaction: it goes through a Squads transaction buffer first. */
  buffered?: boolean;
};

/** What drafting reads from chain. */
export type SquadsReader = {
  /** null when there is no Squads v4 multisig at the address. */
  readMultisig(address: string): Promise<DecodedMultisigState | null>;
  /** An account's SOL balance in lamports (the vault's, or the proposer's). */
  lamports(address: string): Promise<number>;
  /** null when the proposal account does not exist. */
  readProposal(multisig: string, transactionIndex: number): Promise<ProposalState | null>;
  /** Who created the vault transaction at this index; null when there is none. */
  transactionCreator(multisig: string, transactionIndex: number): Promise<string | null>;
  /** The Memo instruction's text in the vault transaction at this index; null when there is none. */
  vaultMemo(multisig: string, transactionIndex: number): Promise<string | null>;
  /** How much of a mint an owner holds, in raw units (native SOL: lamports). */
  tokenBalance(owner: string, mint: string): Promise<bigint>;
  /** Lookup tables by address, with their addresses; throws when one is missing. */
  lookupTables(addresses: string[]): Promise<LookupTable[]>;
  /** A transaction's outcome by signature, once confirmed: "ok", "failed" (landed with an error); null when not (yet) confirmed or unknown. */
  signatureStatus(signature: string): Promise<"ok" | "failed" | null>;
};

/** Sends a draft as the proposer. */
export type DraftSender = {
  /** The proposer's public key (base58). */
  proposer: string;
  /** Sends (preflight on) and returns at once; throws DraftTransactionError("failed") when refused at send. A buffered plan sends and confirms its buffer transactions first. */
  send(plan: DraftPlan): Promise<{ signature: string }>;
  /** Waits for confirmation; throws DraftTransactionError with outcome "failed" or "unknown". */
  confirm(signature: string): Promise<void>;
};

export type Simulation = { ok: boolean; error: string | null; logs: string[]; unitsConsumed: number | null };

export const vaultAddress = (multisigAddress: string, index = 0) =>
  multisig.getVaultPda({ multisigPda: new PublicKey(multisigAddress), index })[0].toBase58();

export const proposalAddress = (multisigAddress: string, transactionIndex: number) =>
  multisig.getProposalPda({ multisigPda: new PublicKey(multisigAddress), transactionIndex: BigInt(transactionIndex) })[0].toBase58();

/** Squads v4 TransactionBuffer PDA: seeds "multisig", multisig, "transaction_buffer", creator, buffer index (state/transaction_buffer.rs, instructions/transaction_buffer_create.rs). */
export function transactionBufferAddress(multisigAddress: string, creator: string, bufferIndex: number): string {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("multisig"), new PublicKey(multisigAddress).toBuffer(), Buffer.from("transaction_buffer"), new PublicKey(creator).toBuffer(), Buffer.from([bufferIndex])],
    multisig.PROGRAM_ID,
  )[0].toBase58();
}

export function createSquadsReader(connection: Connection): SquadsReader {
  async function vaultTransaction(multisigAddress: string, transactionIndex: number) {
    const [address] = multisig.getTransactionPda({ multisigPda: new PublicKey(multisigAddress), index: BigInt(transactionIndex) });
    const info = await connection.getAccountInfo(address);
    if (!info || info.owner.toBase58() !== SQUADS_V4_PROGRAM_ID) return null;
    return multisig.accounts.VaultTransaction.fromAccountInfo(info)[0];
  }
  async function lookupTables(addresses: string[]): Promise<LookupTable[]> {
    return Promise.all(
      addresses.map(async (key) => {
        const { value } = await connection.getAddressLookupTable(new PublicKey(key));
        if (!value) throw new Error(`lookup table ${key} not found`);
        return { key, addresses: value.state.addresses.map((a) => a.toBase58()) };
      }),
    );
  }
  return {
    async readMultisig(address) {
      const info = await connection.getAccountInfo(new PublicKey(address));
      if (!info || info.owner.toBase58() !== SQUADS_V4_PROGRAM_ID) return null;
      return decodeSquadsMultisigState(new Uint8Array(info.data));
    },
    lamports: (address) => connection.getBalance(new PublicKey(address)),
    async readProposal(multisigAddress, transactionIndex) {
      const info = await connection.getAccountInfo(new PublicKey(proposalAddress(multisigAddress, transactionIndex)));
      if (!info || info.owner.toBase58() !== SQUADS_V4_PROGRAM_ID) return null;
      const [proposal] = multisig.accounts.Proposal.fromAccountInfo(info);
      return { status: proposalStatus(proposal.status.__kind), approvals: proposal.approved.length, rejections: proposal.rejected.length };
    },
    async transactionCreator(multisigAddress, transactionIndex) {
      return (await vaultTransaction(multisigAddress, transactionIndex))?.creator.toBase58() ?? null;
    },
    async vaultMemo(multisigAddress, transactionIndex) {
      const transaction = await vaultTransaction(multisigAddress, transactionIndex);
      if (!transaction) return null;
      const { message } = transaction;
      const lookups = message.addressTableLookups.map((l) => ({ key: l.accountKey.toBase58(), writable: Array.from(l.writableIndexes), readonly: Array.from(l.readonlyIndexes) }));
      // Program ids can come from a lookup table too (the SDK's compiler allows it): resolve them when there are any.
      const tables = lookups.length > 0 ? await lookupTables(lookups.map((l) => l.key)) : [];
      const memo = message.instructions.find((ix) => messageKeys(message.accountKeys.map((k) => k.toBase58()), lookups, tables)[ix.programIdIndex] === MEMO_PROGRAM_ID);
      return memo ? Buffer.from(memo.data).toString("utf8") : null;
    },
    async tokenBalance(owner, mint) {
      if (mint === NATIVE_SOL_ADDRESS) return BigInt(await connection.getBalance(new PublicKey(owner)));
      const { value } = await connection.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: new PublicKey(mint) });
      return value.reduce((sum, a) => sum + BigInt((a.account.data.parsed as { info: { tokenAmount: { amount: string } } }).info.tokenAmount.amount), BigInt(0));
    },
    lookupTables,
    async signatureStatus(signature) {
      const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      const status = value[0];
      if (!status || (status.confirmationStatus !== "confirmed" && status.confirmationStatus !== "finalized")) return null;
      return status.err ? "failed" : "ok";
    },
  };
}

/**
 * A v0-style message's account keys in index order: the static keys, then
 * every table's writable lookups, then every table's read-only lookups.
 */
export function messageKeys(staticKeys: string[], lookups: { key: string; writable: number[]; readonly: number[] }[], tables: LookupTable[]): string[] {
  const table = (key: string) => tables.find((t) => t.key === key)?.addresses ?? [];
  const writable = lookups.flatMap((l) => l.writable.map((i) => table(l.key)[i]));
  const readonly = lookups.flatMap((l) => l.readonly.map((i) => table(l.key)[i]));
  return [...staticKeys, ...writable, ...readonly];
}

function proposalStatus(kind: string): ProposalStatus {
  const found = PROPOSAL_STATUSES.find((s) => s === kind);
  if (!found) throw new Error(`unknown proposal status ${kind}`);
  return found;
}

const toInstruction = (ix: JupiterInstruction) =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, "base64"),
  });

const memoInstruction = (memo: string) => new TransactionInstruction({ programId: new PublicKey(MEMO_PROGRAM_ID), keys: [], data: Buffer.from(memo, "utf8") });

/** The lookup tables as web3 accounts (only their addresses matter to compile and execute). */
export const lookupTableAccounts = (tables: LookupTable[]) =>
  tables.map(
    (t) =>
      new AddressLookupTableAccount({
        key: new PublicKey(t.key),
        state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: t.addresses.map((a) => new PublicKey(a)) },
      }),
  );

/** The instructions the vault runs when the vote is executed: the action, then the Memo. */
export function vaultInstructions(plan: DraftPlan): TransactionInstruction[] {
  const [vault] = multisig.getVaultPda({ multisigPda: new PublicKey(plan.multisig), index: plan.vaultIndex });
  const { action } = plan;
  const head =
    action.kind === "transfer"
      ? [SystemProgram.transfer({ fromPubkey: vault, toPubkey: new PublicKey(action.destination), lamports: action.lamports })]
      : action.kind === "swap"
        ? action.instructions.map(toInstruction)
        : [];
  return [...head, memoInstruction(plan.memo)];
}

const planTables = (plan: DraftPlan) => (plan.action.kind === "swap" ? lookupTableAccounts(plan.action.lookupTables) : []);

function vaultMessage(plan: DraftPlan, blockhash: string): TransactionMessage {
  const [vault] = multisig.getVaultPda({ multisigPda: new PublicKey(plan.multisig), index: plan.vaultIndex });
  return new TransactionMessage({ payerKey: vault, recentBlockhash: blockhash, instructions: vaultInstructions(plan) });
}

const proposalCreate = (plan: DraftPlan, proposer: PublicKey) =>
  multisig.instructions.proposalCreate({ multisigPda: new PublicKey(plan.multisig), transactionIndex: BigInt(plan.transactionIndex), creator: proposer, rentPayer: proposer, isDraft: false });

const compile = (payer: PublicKey, blockhash: string, instructions: TransactionInstruction[]) => compileWith(payer, blockhash, instructions, []);

const compileWith = (payer: PublicKey, blockhash: string, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[]) =>
  new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message(tables));

/**
 * The vault transaction (its action plus a Memo with the reason) and its
 * proposal, created together in one transaction the proposer signs and pays
 * for (fees and rent). draft: false, so members can vote at once. Pure: no network.
 */
export function buildDraftTransaction(plan: DraftPlan, proposer: PublicKey, blockhash: string): VersionedTransaction {
  return compile(proposer, blockhash, createInstructions(plan, proposer, blockhash));
}

/** vault_transaction_create then proposal_create, both created and paid (rent) by `creator`. */
function createInstructions(plan: DraftPlan, creator: PublicKey, blockhash: string): TransactionInstruction[] {
  return [
    multisig.instructions.vaultTransactionCreate({
      multisigPda: new PublicKey(plan.multisig),
      transactionIndex: BigInt(plan.transactionIndex),
      creator,
      rentPayer: creator,
      vaultIndex: plan.vaultIndex,
      ephemeralSigners: 0,
      transactionMessage: vaultMessage(plan, blockhash),
      addressLookupTableAccounts: planTables(plan),
    }),
    proposalCreate(plan, creator),
  ];
}

/**
 * Compute units a member's create transaction asks for before it is measured (our choice): creating a vault
 * transaction and its proposal is far below this; the measured number + 20% replaces it (createUnitsFor).
 */
export const CREATE_COMPUTE_UNITS = 400_000;

/** The compute unit limit for a member's create, from its simulation: measured + 20%, never above CREATE_COMPUTE_UNITS. */
export const createUnitsFor = (unitsConsumed: number | null) =>
  unitsConsumed !== null && Number.isFinite(unitsConsumed) && unitsConsumed > 0 ? Math.min(withHeadroom(unitsConsumed), CREATE_COMPUTE_UNITS) : CREATE_COMPUTE_UNITS;

/**
 * A suggested vote created by a squad member (Level 1, brief 2026-12-06): a compute unit limit (so the wallet
 * need not add one), then vault_transaction_create and proposal_create with the member as creator and rent payer,
 * in one transaction the member signs and pays for. No Thresh key. Pure: no network.
 */
export function buildMemberCreateTransaction(plan: DraftPlan, member: PublicKey, blockhash: string, units = CREATE_COMPUTE_UNITS): VersionedTransaction {
  return compile(member, blockhash, [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...createInstructions(plan, member, blockhash)]);
}

/** Bytes of a member's create transaction for this plan (signature slot included); Infinity when it can't be serialized. */
export function memberCreateSize(plan: DraftPlan): number {
  try {
    return buildMemberCreateTransaction({ ...plan, buffered: false }, SIZE_PROBE_KEY, SIZE_PROBE_BLOCKHASH).serialize().length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Whether a member's create fits one transaction with this many bytes kept free for the wallet's own instructions. */
export const fitsMemberCreate = (plan: DraftPlan, headroomBytes: number) => memberCreateSize(plan) <= MAX_TRANSACTION_BYTES - headroomBytes;

const SIZE_PROBE_KEY = new PublicKey("W6G1dJmVNb7VhS3i9LdsQXzAtoviowTsGDZhzMnS4h3");
const SIZE_PROBE_BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";

/** Bytes of the one-transaction create for this plan (signature slot included); Infinity when it can't even be serialized. */
export function draftTransactionSize(plan: DraftPlan): number {
  try {
    return buildDraftTransaction({ ...plan, buffered: false }, SIZE_PROBE_KEY, SIZE_PROBE_BLOCKHASH).serialize().length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export const fitsOneTransaction = (plan: DraftPlan) => draftTransactionSize(plan) <= MAX_TRANSACTION_BYTES;

/**
 * Compute units asked for when a member executes a vote: a swap inside the
 * vault (setup, swap, cleanup, run through Squads) can need far more than the
 * default 200k. With no compute unit price set the limit costs nothing extra.
 */
export const EXECUTE_COMPUTE_UNITS = 1_400_000;

/** The runtime's ceiling on loaded account data per transaction (64 MiB); also its default when no limit is set. */
export const MAX_LOADED_ACCOUNTS_DATA_BYTES = 64 * 1024 * 1024;
/** ComputeBudget instruction SetLoadedAccountsDataSizeLimit: discriminator 4, then a u32 LE byte limit (web3.js 1.99 has no helper). */
const SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 4;
/** Margin over a measured simulation: ceil(measured * 6 / 5), i.e. 20% more (integer math, so no float drift). */
const withHeadroom = (measured: number) => Math.ceil((measured * 6) / 5);

export function setLoadedAccountsDataSizeLimit(bytes: number): TransactionInstruction {
  const data = Buffer.alloc(5);
  data.writeUInt8(SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT, 0);
  data.writeUInt32LE(bytes, 1);
  return new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [], data });
}

export type ExecuteLimits = { units: number; loadedBytes: number };

/** What one simulation of the execute transaction reported (the node's own numbers). */
export type ExecuteMeasure = { ok: boolean; unitsConsumed: number | null; loadedAccountsDataSize: number | null };

const isPositiveNumber = (n: number | null): n is number => n !== null && Number.isFinite(n) && n > 0;

/**
 * The limits to ask for, from a simulation: each measured number plus 20%, the compute units capped at
 * EXECUTE_COMPUTE_UNITS and the data size at 64 MiB. null (keep the generous default) when the simulation
 * failed or lacks either number: an execute is never blocked because measuring failed. Pure.
 */
export function chooseExecuteLimits(measure: ExecuteMeasure): ExecuteLimits | null {
  if (!measure.ok || !isPositiveNumber(measure.unitsConsumed) || !isPositiveNumber(measure.loadedAccountsDataSize)) return null;
  return {
    units: Math.min(withHeadroom(measure.unitsConsumed), EXECUTE_COMPUTE_UNITS),
    loadedBytes: Math.min(withHeadroom(measure.loadedAccountsDataSize), MAX_LOADED_ACCOUNTS_DATA_BYTES),
  };
}

/** The two budget instructions an execute transaction starts with: compute units, then loaded account data size. */
export const executeBudgetInstructions = (limits: ExecuteLimits): TransactionInstruction[] => [
  ComputeBudgetProgram.setComputeUnitLimit({ units: limits.units }),
  setLoadedAccountsDataSizeLimit(limits.loadedBytes),
];

/**
 * Accounts one transaction may lock. 64 is the long-standing runtime limit;
 * kept as the bound (our choice) so a vote never relies on a raised limit.
 */
export const MAX_TRANSACTION_ACCOUNTS = 64;

export type ExecuteShape = { bytes: number; accounts: number };

/**
 * The shape of the transaction a member sends to execute this vote
 * (the compute unit and loaded-data limits, then vault_transaction_execute): the Squads accounts, then the message's lookup
 * tables and every account of the vault message as remaining accounts, the
 * same layout as the SDK's accountsForTransactionExecute, compiled with the
 * route's lookup tables. The message's data stays on chain, so this is what
 * must fit Solana's limits at execution, buffered or not. Pure.
 */
export function executeTransactionShape(plan: DraftPlan, member: PublicKey = SIZE_PROBE_KEY): ExecuteShape {
  const multisigPda = new PublicKey(plan.multisig);
  const tables = planTables(plan);
  try {
    const message = vaultMessage(plan, SIZE_PROBE_BLOCKHASH).compileToV0Message(tables);
    const keys = message.getAccountKeys({ addressLookupTableAccounts: tables });
    const remaining = [
      ...message.addressTableLookups.map((l) => ({ pubkey: l.accountKey, isSigner: false, isWritable: false })),
      ...Array.from({ length: keys.length }, (_, i) => ({ pubkey: keys.get(i) as PublicKey, isSigner: false, isWritable: message.isAccountWritable(i) })),
    ];
    const [transaction] = multisig.getTransactionPda({ multisigPda, index: BigInt(plan.transactionIndex) });
    const [proposal] = multisig.getProposalPda({ multisigPda, transactionIndex: BigInt(plan.transactionIndex) });
    const execute = multisig.generated.createVaultTransactionExecuteInstruction({ multisig: multisigPda, proposal, transaction, member, anchorRemainingAccounts: remaining });
    // With both budget limits first (the data-size limit is a fixed-width u32, so any value probes the same size): the largest transaction members are given.
    const budget = executeBudgetInstructions({ units: EXECUTE_COMPUTE_UNITS, loadedBytes: MAX_LOADED_ACCOUNTS_DATA_BYTES });
    const tx = compileWith(member, SIZE_PROBE_BLOCKHASH, [...budget, execute], tables);
    const looked = tx.message.addressTableLookups.reduce((sum, l) => sum + l.writableIndexes.length + l.readonlyIndexes.length, 0);
    return { bytes: tx.serialize().length, accounts: tx.message.staticAccountKeys.length + looked };
  } catch {
    return { bytes: Number.POSITIVE_INFINITY, accounts: Number.POSITIVE_INFINITY };
  }
}

/** Whether members could execute this vote: its execute transaction within 1232 bytes and the account limit. */
export function fitsExecution(plan: DraftPlan): boolean {
  const shape = executeTransactionShape(plan);
  return shape.bytes <= MAX_TRANSACTION_BYTES && shape.accounts <= MAX_TRANSACTION_ACCOUNTS;
}

/** Bytes of the vault message carried per buffer transaction: each one then stays well under 1232 bytes. */
export const BUFFER_CHUNK_BYTES = 800;

/**
 * A message too big for one transaction, through a Squads transaction buffer:
 * transaction_buffer_create with the first chunk, transaction_buffer_extend
 * for the rest, then vault_transaction_create_from_buffer (which closes the
 * buffer back to the proposer) with the proposal. In that order, each signed
 * by the proposer alone. Pure: no network.
 */
export function buildBufferedDraft(plan: DraftPlan, proposer: PublicKey, blockhash: string, bufferIndex: number): VersionedTransaction[] {
  const multisigPda = new PublicKey(plan.multisig);
  const [vault] = multisig.getVaultPda({ multisigPda, index: plan.vaultIndex });
  const message = multisig.utils.transactionMessageToMultisigTransactionMessageBytes({ message: vaultMessage(plan, blockhash), addressLookupTableAccounts: planTables(plan), vaultPda: vault });
  const buffer = new PublicKey(transactionBufferAddress(plan.multisig, proposer.toBase58(), bufferIndex));
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < message.length; at += BUFFER_CHUNK_BYTES) chunks.push(message.subarray(at, at + BUFFER_CHUNK_BYTES));

  const { generated } = multisig;
  const create = generated.createTransactionBufferCreateInstruction(
    { multisig: multisigPda, transactionBuffer: buffer, creator: proposer, rentPayer: proposer },
    {
      args: {
        bufferIndex,
        vaultIndex: plan.vaultIndex,
        finalBufferHash: [...createHash("sha256").update(message).digest()],
        finalBufferSize: message.length,
        buffer: chunks[0],
      },
    },
  );
  const extends_ = chunks.slice(1).map((chunk) => generated.createTransactionBufferExtendInstruction({ multisig: multisigPda, transactionBuffer: buffer, creator: proposer }, { args: { buffer: chunk } }));
  const [transaction] = multisig.getTransactionPda({ multisigPda, index: BigInt(plan.transactionIndex) });
  const fromBuffer = generated.createVaultTransactionCreateFromBufferInstruction(
    {
      vaultTransactionCreateItemMultisig: multisigPda,
      vaultTransactionCreateItemTransaction: transaction,
      vaultTransactionCreateItemCreator: proposer,
      vaultTransactionCreateItemRentPayer: proposer,
      vaultTransactionCreateItemSystemProgram: SystemProgram.programId,
      transactionBuffer: buffer,
      creator: proposer,
    },
    // The program takes the message from the buffer and requires this placeholder (vault_transaction_create_from_buffer.rs).
    { args: { vaultIndex: plan.vaultIndex, ephemeralSigners: 0, transactionMessage: new Uint8Array([0, 0, 0, 0, 0, 0]), memo: null } },
  );
  return [compile(proposer, blockhash, [create]), ...extends_.map((ix) => compile(proposer, blockhash, [ix])), compile(proposer, blockhash, [fromBuffer, proposalCreate(plan, proposer)])];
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

/** Buffer indexes Thresh tries: a buffer left by a failed earlier draft keeps its index taken until it is closed. */
const BUFFER_INDEXES = 8;

export type SenderOptions = ConfirmOptions & { network?: SolanaNetwork };

export function createDraftSender(connection: Connection, proposer: Keypair, options: SenderOptions = {}): DraftSender {
  const { network = "devnet", ...confirm } = options;
  const unreachable = () => new DraftTransactionError(`couldn't reach ${network} to send the draft`, null, "failed");

  async function blockhash(): Promise<string> {
    try {
      return (await connection.getLatestBlockhash("confirmed")).blockhash;
    } catch {
      // Nothing was sent: a definite failure (the message carries no RPC details).
      throw unreachable();
    }
  }

  async function sendOne(tx: VersionedTransaction): Promise<string> {
    tx.sign([proposer]);
    try {
      // Preflight on: a refused draft (e.g. a permission error) fails here and costs nothing.
      return await connection.sendTransaction(tx, { preflightCommitment: "confirmed" });
    } catch (error) {
      throw new DraftTransactionError(`send failed: ${programLogs(error)}`, null, "failed");
    }
  }

  async function freeBufferIndex(multisigAddress: string): Promise<number> {
    const addresses = Array.from({ length: BUFFER_INDEXES }, (_, i) => new PublicKey(transactionBufferAddress(multisigAddress, proposer.publicKey.toBase58(), i)));
    const infos = await connection.getMultipleAccountsInfo(addresses).catch(() => {
      throw unreachable();
    });
    const free = infos.findIndex((info) => info === null);
    if (free < 0) throw new DraftTransactionError("every transaction buffer Thresh may use is taken by an earlier draft", null, "failed");
    return free;
  }

  return {
    proposer: proposer.publicKey.toBase58(),
    async send(plan) {
      const hash = await blockhash();
      if (!plan.buffered) return { signature: await sendOne(buildDraftTransaction(plan, proposer.publicKey, hash)) };
      const txs = buildBufferedDraft(plan, proposer.publicKey, hash, await freeBufferIndex(plan.multisig));
      for (const tx of txs.slice(0, -1)) {
        const signature = await sendOne(tx);
        try {
          await confirmSignature(connection, signature, confirm);
        } catch (error) {
          // The vault transaction was not created: nothing to settle, the rule is free again.
          throw new DraftTransactionError(`buffer step failed: ${error instanceof Error ? error.message : "unknown"}`, null, "failed");
        }
      }
      return { signature: await sendOne(txs[txs.length - 1]) };
    },
    async confirm(signature) {
      await confirmSignature(connection, signature, confirm);
    },
  };
}

/** Placeholder blockhash for simulations: the node replaces it (replaceRecentBlockhash). */
export const SIMULATION_BLOCKHASH = SIZE_PROBE_BLOCKHASH;

/** Simulates without a real signature or a fresh blockhash (the node replaces it). Sends nothing. */
export async function simulate(connection: Pick<Connection, "simulateTransaction">, tx: VersionedTransaction): Promise<Simulation> {
  // sigVerify off and the blockhash replaced: nothing needs a real signature, nothing goes stale.
  const { value } = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  return { ok: value.err === null, error: value.err === null ? null : JSON.stringify(value.err), logs: value.logs ?? [], unitsConsumed: value.unitsConsumed ?? null };
}

/**
 * The vault's own instructions as members would execute them, simulated now:
 * proves the swap can execute (a route whose quote can't be met at once never
 * will be). The fee is paid by feePayer (Thresh's funded key, standing in for
 * the member who executes; at execution a member pays it, never the vault),
 * and the vault stays the signer of its instructions, so a vault holding no
 * SOL can still swap a token. Throws when the message can't be built into one
 * transaction (too big): the caller treats that route as unusable. Sends nothing.
 */
export function vaultMessageTransaction(plan: DraftPlan, feePayer: PublicKey): VersionedTransaction {
  return compileWith(feePayer, SIMULATION_BLOCKHASH, vaultInstructions(plan), planTables(plan));
}

export function simulateVaultMessage(connection: Pick<Connection, "simulateTransaction">, plan: DraftPlan, feePayer: PublicKey): Promise<Simulation> {
  const tx = vaultMessageTransaction(plan, feePayer);
  // A transaction over the packet limit can't be simulated (web3.js can't even serialize it); say so instead of sending it.
  let bytes: number;
  try {
    bytes = tx.serialize().length;
  } catch {
    bytes = Number.POSITIVE_INFINITY;
  }
  if (bytes > MAX_TRANSACTION_BYTES) return Promise.reject(new RangeError("the vault message is too big to simulate as one transaction"));
  return simulate(connection, tx);
}

/**
 * Simulates a draft without sending anything: the create transaction (for a
 * buffered plan, its first buffer transaction) as the proposer would send it,
 * and the vault's own message with the proposer paying the fee
 * (simulateVaultMessage). A buffered plan's message is too big to simulate as
 * one transaction: vault is null, and its execute shape was checked instead.
 */
export async function simulateDraft(connection: Connection, proposer: PublicKey, plan: DraftPlan): Promise<{ create: Simulation; vault: Simulation | null }> {
  const createTx = plan.buffered ? buildBufferedDraft(plan, proposer, SIMULATION_BLOCKHASH, 0)[0] : buildDraftTransaction(plan, proposer, SIMULATION_BLOCKHASH);
  const [create, vault] = await Promise.all([simulate(connection, createTx), plan.buffered ? null : simulateVaultMessage(connection, plan, proposer)]);
  return { create, vault };
}

/** What measuring a member's create needs from a connection. */
export type CreateConnection = Pick<Connection, "getLatestBlockhash" | "simulateTransaction" | "getFeeForMessage">;

/**
 * A member's create with a fresh blockhash, measured (Level 1): simulated once (sigVerify off, nothing sent) with
 * the vault transaction and proposal accounts returned, then built with the measured compute units + 20%. What the
 * member pays is the rent those two new accounts hold after the simulation (the deposit Squads keeps for the
 * proposal) plus the network fee for the message, so it doesn't depend on how the node accounts for the fee.
 */
export async function measureMemberCreate(connection: CreateConnection, plan: DraftPlan, member: PublicKey): Promise<{ transaction: VersionedTransaction; simulation: Simulation; costLamports: number | null; bytes: number }> {
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const multisigPda = new PublicKey(plan.multisig);
  const [transactionPda] = multisig.getTransactionPda({ multisigPda, index: BigInt(plan.transactionIndex) });
  const [proposalPda] = multisig.getProposalPda({ multisigPda, transactionIndex: BigInt(plan.transactionIndex) });
  const probe = buildMemberCreateTransaction(plan, member, blockhash);
  const { value } = await connection.simulateTransaction(probe, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: "confirmed",
    accounts: { encoding: "base64", addresses: [transactionPda.toBase58(), proposalPda.toBase58()] },
  });
  const simulation: Simulation = { ok: value.err === null, error: value.err === null ? null : JSON.stringify(value.err), logs: value.logs ?? [], unitsConsumed: value.unitsConsumed ?? null };
  const transaction = buildMemberCreateTransaction(plan, member, blockhash, createUnitsFor(simulation.ok ? simulation.unitsConsumed : null));
  let costLamports: number | null = null;
  if (simulation.ok) {
    const rent = (value.accounts ?? []).reduce((sum, account) => sum + (account?.lamports ?? 0), 0);
    const fee = (await connection.getFeeForMessage(transaction.message, "confirmed").catch(() => ({ value: null }))).value;
    costLamports = rent > 0 && fee !== null ? rent + fee : null;
  }
  return { transaction, simulation, costLamports, bytes: transaction.serialize().length };
}

/** The program's own error lines from a failed send (simulation logs), or the error's name. */
export function programLogs(error: unknown): string {
  const logs = (error as { logs?: unknown }).logs;
  if (Array.isArray(logs)) {
    const lines = logs.filter((l): l is string => typeof l === "string" && /Error|failed/i.test(l));
    if (lines.length > 0) return lines.slice(-3).join(" | ");
  }
  return error instanceof Error ? error.name : "unknown error";
}

/**
 * What a failed send means. Only a positive refusal is a definite failure: the node ran preflight and the simulation
 * failed, or it rejected the signature, so nothing was forwarded. Anything else leaves the outcome unknown (the node
 * may have taken it) and the row stays pending, settled by its signature: a timeout, a lost response, an HTTP error,
 * any other error the RPC answers with (e.g. an internal error), and "already processed", which means that very
 * transaction is on chain already.
 */
export function sendFailure(error: unknown, signature: string | null): DraftTransactionError {
  const answer = error instanceof SendTransactionError ? error.transactionError.message : "";
  const refused = /Transaction simulation failed|Transaction signature verification failure/i.test(answer) && !/already been processed/i.test(answer);
  return refused
    ? new DraftTransactionError(`Solana refused the proposal: ${programLogs(error)}. Review again.`, null, "failed")
    : new DraftTransactionError("sent, but Solana's answer was lost", signature, "unknown");
}

/** The proposer's keypair from its secret bytes (see draft-env.ts: never log either). */
export const proposerKeypair = (secret: Uint8Array) => Keypair.fromSecretKey(secret);

export { DraftTransactionError };
