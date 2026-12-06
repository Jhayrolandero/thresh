import * as multisig from "@sqds/multisig";
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";

import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisigState, type DecodedMultisigState } from "@/features/treasury/data/solana/squads";
import { encodeBase58 } from "@/features/treasury/domain/base58";

import { PROPOSAL_STATUSES, type ProposalStatus } from "../domain/vote-draft";
import type { ProposalVotes, VaultEffect, VoteAction } from "../domain/vote-rights";
import {
  EXECUTE_COMPUTE_UNITS,
  MAX_TRANSACTION_BYTES,
  MEMO_PROGRAM_ID,
  SIMULATION_BLOCKHASH,
  chooseExecuteLimits,
  executeBudgetInstructions,
  messageKeys,
  proposalAddress,
  type ExecuteLimits,
  type LookupTable,
} from "./squads-chain";

/**
 * Approve, reject, cancel and execute transactions for a Squads vote, built for the
 * member who signs them (the member is the fee payer). Nothing here holds or
 * reads a key: the member's own wallet signs in the browser.
 */

/** What reading and building need from a connection (tests pass a fake). */
export type VoteConnection = Pick<Connection, "getMultipleAccountsInfo" | "getAccountInfo" | "getAddressLookupTable">;

/** The Squad, the proposal and the vault transaction of one vote, read on chain. null parts are missing (or not Squads accounts). */
export type VoteChainState = {
  multisig: DecodedMultisigState | null;
  proposal: ProposalVotes | null;
  effect: VaultEffect | null;
};

export type VoteInput = { action: VoteAction; multisig: string; transactionIndex: number; member: string };

const SYSTEM_PROGRAM_ID = SystemProgram.programId.toBase58();
const COMPUTE_BUDGET_PROGRAM_ID = ComputeBudgetProgram.programId.toBase58();
/**
 * Lighthouse (lighthouse.voyage): wallets such as Phantom add its assertion instructions to mainnet
 * transactions. They only check account state and fail the transaction if it changed; they can't move funds.
 * Confirmed on a mainnet Approve, 2026-12-06 (the wallet's version added this program).
 */
const LIGHTHOUSE_PROGRAM_ID = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
/**
 * The Lighthouse instructions that only assert (its Borsh enum index, the first data byte):
 * 2 AssertAccountData … 15 AssertSysvarClock. Never 0 MemoryWrite / 1 MemoryClose (they pay rent from the
 * signer through the System Program) nor 16-17 (they call other programs). Source: Jac0xb/lighthouse
 * programs/lighthouse/src/instruction.rs, read 2026-12-06 (Codex review).
 */
const LIGHTHOUSE_ASSERTIONS = { first: 2, last: 15 };

/**
 * A wallet's own addition: a compute budget instruction, or a Lighthouse assertion.
 * Signer/writable flags are per transaction, not per instruction: an assertion on the member's wallet or the
 * proposal shows that account as signer/writable because the vote itself uses it that way (seen on mainnet:
 * variant 2 with a writable target, 2026-12-06). So an assertion may name a signer/writable account only if the
 * vote Thresh built already makes it one (`privileged`); it can't bring in a new one.
 */
function isWalletAdded(ix: TransactionInstruction, privileged: ReadonlySet<string>): boolean {
  const program = ix.programId.toBase58();
  if (program === COMPUTE_BUDGET_PROGRAM_ID) return true;
  if (program !== LIGHTHOUSE_PROGRAM_ID) return false;
  const variant = ix.data[0];
  const asserts = variant !== undefined && variant >= LIGHTHOUSE_ASSERTIONS.first && variant <= LIGHTHOUSE_ASSERTIONS.last;
  return asserts && ix.keys.every((k) => (!k.isSigner && !k.isWritable) || privileged.has(k.pubkey.toBase58()));
}

/** The accounts the built vote itself signs with or writes to (the payer included). */
const privilegedAccounts = (reference: TransactionInstruction[], member: string): ReadonlySet<string> =>
  new Set([member, ...reference.flatMap((ix) => ix.keys.filter((k) => k.isSigner || k.isWritable).map((k) => k.pubkey.toBase58()))]);
/** SystemProgram Transfer: u32 instruction index 2, then u64 lamports. */
const TRANSFER_INDEX = 2;

const transactionAddress = (multisigAddress: string, transactionIndex: number) =>
  multisig.getTransactionPda({ multisigPda: new PublicKey(multisigAddress), index: BigInt(transactionIndex) })[0];

function proposalStatus(kind: string): ProposalStatus {
  const found = PROPOSAL_STATUSES.find((s) => s === kind);
  if (!found) throw new Error(`unknown proposal status ${kind}`);
  return found;
}

/** The Squad, the proposal (who approved and rejected) and what the vault transaction does, in one account read (plus lookup tables, if any). */
export async function readVoteState(connection: VoteConnection, multisigAddress: string, transactionIndex: number): Promise<VoteChainState> {
  const addresses = [new PublicKey(multisigAddress), new PublicKey(proposalAddress(multisigAddress, transactionIndex)), transactionAddress(multisigAddress, transactionIndex)];
  const [multisigInfo, proposalInfo, transactionInfo] = await connection.getMultipleAccountsInfo(addresses);
  const ours = (info: typeof multisigInfo): info is NonNullable<typeof multisigInfo> => info !== null && info.owner.toBase58() === SQUADS_V4_PROGRAM_ID;

  let proposal: ProposalVotes | null = null;
  if (ours(proposalInfo)) {
    const [account] = multisig.accounts.Proposal.fromAccountInfo(proposalInfo);
    proposal = { status: proposalStatus(account.status.__kind), approvedBy: account.approved.map((k) => k.toBase58()), rejectedBy: account.rejected.map((k) => k.toBase58()), cancelledBy: account.cancelled.map((k) => k.toBase58()) };
  }
  let effect: VaultEffect | null = null;
  if (ours(transactionInfo)) {
    const [account] = multisig.accounts.VaultTransaction.fromAccountInfo(transactionInfo);
    effect = await vaultEffect(connection, account.message);
  }
  return { multisig: ours(multisigInfo) ? decodeSquadsMultisigState(new Uint8Array(multisigInfo.data)) : null, proposal, effect };
}

type StoredMessage = multisig.generated.VaultTransactionMessage;

/** The transfers and memo of a stored vault message; every other instruction is counted. Lookup tables are read only when the message has some. */
async function vaultEffect(connection: VoteConnection, message: StoredMessage): Promise<VaultEffect> {
  const lookups = message.addressTableLookups.map((l) => ({ key: l.accountKey.toBase58(), writable: Array.from(l.writableIndexes), readonly: Array.from(l.readonlyIndexes) }));
  const tables: LookupTable[] = await Promise.all(
    lookups.map(async ({ key }) => {
      const { value } = await connection.getAddressLookupTable(new PublicKey(key));
      return { key, addresses: value ? value.state.addresses.map((a) => a.toBase58()) : [] };
    }),
  );
  return describeMessage(message, messageKeys(message.accountKeys.map((k) => k.toBase58()), lookups, tables));
}

/** Pure: the effect of a stored vault message, given its account keys in index order. */
export function describeMessage(message: Pick<StoredMessage, "instructions">, keys: string[]): VaultEffect {
  const effect: VaultEffect = { transfers: [], memo: null, otherInstructions: 0 };
  for (const ix of message.instructions) {
    const program = keys[ix.programIdIndex];
    const data = Buffer.from(ix.data);
    if (program === MEMO_PROGRAM_ID) effect.memo = data.toString("utf8");
    else if (program === SYSTEM_PROGRAM_ID && data.length === 12 && data.readUInt32LE(0) === TRANSFER_INDEX && ix.accountIndexes.length >= 2) {
      effect.transfers.push({ lamports: Number(data.readBigUInt64LE(4)), to: keys[ix.accountIndexes[1]] });
    } else effect.otherInstructions += 1;
  }
  return effect;
}

export type BuiltVote = { instructions: TransactionInstruction[]; lookupTables: AddressLookupTableAccount[] };

/**
 * The instructions of one vote action, signed by the member: proposal_approve,
 * proposal_reject or proposal_cancel_v2, or vault_transaction_execute (the SDK reads the vault
 * transaction and its lookup tables for the accounts it needs; a draft made
 * through a transaction buffer is an ordinary vault transaction by then).
 */
export async function voteInstructions(connection: VoteConnection, input: VoteInput): Promise<BuiltVote> {
  const multisigPda = new PublicKey(input.multisig);
  const member = new PublicKey(input.member);
  const transactionIndex = BigInt(input.transactionIndex);
  if (input.action === "approve") return { instructions: [multisig.instructions.proposalApprove({ multisigPda, transactionIndex, member })], lookupTables: [] };
  if (input.action === "reject") return { instructions: [multisig.instructions.proposalReject({ multisigPda, transactionIndex, member })], lookupTables: [] };
  // V2 does what proposal_cancel does, then grows the proposal account when the cancel vote needs room (the member pays the rent).
  // Squads v4 programs/squads_multisig_program/src/instructions/proposal_vote.rs, read 2026-12-06.
  if (input.action === "cancel") return { instructions: [multisig.instructions.proposalCancelV2({ multisigPda, transactionIndex, member })], lookupTables: [] };
  const { instruction, lookupTableAccounts } = await multisig.instructions.vaultTransactionExecute({ connection: connection as Connection, multisigPda, transactionIndex, member });
  return { instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: EXECUTE_COMPUTE_UNITS }), instruction], lookupTables: lookupTableAccounts };
}

/** What measuring an execute needs from a connection, on top of reading. */
export type MeasuringConnection = VoteConnection & Pick<Connection, "simulateTransaction">;

/** Pure: the vote with its compute budget instructions replaced by these two limits, placed first. */
export function withExecuteLimits(built: BuiltVote, limits: ExecuteLimits): BuiltVote {
  const rest = built.instructions.filter((ix) => ix.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM_ID);
  return { ...built, instructions: [...executeBudgetInstructions(limits), ...rest] };
}

/**
 * The vote's instructions; an execute carries tight, measured limits. Phantom warns "this dApp could be malicious"
 * when it can't simulate a transaction, and its docs ask for explicit compute unit and loaded-data limits: the execute
 * is simulated once with the generous limits (voteInstructions), then rebuilt with each measured number + 20%.
 * If measuring fails, lacks the numbers or the rebuilt transaction doesn't fit, the generous one is returned: measuring
 * never blocks an execute. Approve, reject and cancel are not measured.
 */
export async function measuredVoteInstructions(connection: MeasuringConnection, input: VoteInput): Promise<BuiltVote> {
  const built = await voteInstructions(connection, input);
  if (input.action !== "execute") return built;
  try {
    const { value } = await connection.simulateTransaction(compileVote(input.member, SIMULATION_BLOCKHASH, built), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
    // web3.js 1.99 doesn't type loadedAccountsDataSize but passes it through from the node's response.
    const loaded = (value as { loadedAccountsDataSize?: number }).loadedAccountsDataSize;
    const limits = chooseExecuteLimits({ ok: value.err === null, unitsConsumed: value.unitsConsumed ?? null, loadedAccountsDataSize: loaded ?? null });
    if (!limits) return built;
    const tight = withExecuteLimits(built, limits);
    return compileVote(input.member, SIMULATION_BLOCKHASH, tight).serialize().length <= MAX_TRANSACTION_BYTES ? tight : built;
  } catch {
    return built;
  }
}

/**
 * A transaction the server built and saved (a member's create, Level 1), as the vote matchesVote compares a signed
 * transaction with: its instructions, decompiled the same way. It uses no lookup tables (the vault message travels as
 * data). Pure.
 */
export function builtFrom(transaction: VersionedTransaction): BuiltVote {
  return { instructions: TransactionMessage.decompile(transaction.message).instructions, lookupTables: [] };
}

/** A signed transaction's signature (its fee payer's, the first), as Solana names the transaction; null when unsigned. Pure. */
export function transactionSignature(tx: VersionedTransaction): string | null {
  const first = tx.signatures[0];
  return first && first.some((b) => b !== 0) ? encodeBase58(first) : null;
}

/** The unsigned transaction: the member pays the fee and is the only signer. Pure. */
export function compileVote(member: string, blockhash: string, built: BuiltVote): VersionedTransaction {
  const message = new TransactionMessage({ payerKey: new PublicKey(member), recentBlockhash: blockhash, instructions: built.instructions }).compileToV0Message(built.lookupTables);
  return new VersionedTransaction(message);
}

export type VoteMatch = { ok: true } | { ok: false; reason: string };

/**
 * Whether a signed transaction is the vote that was built: the expected
 * member pays and signs, and its instructions (compute budget and Lighthouse
 * assertions aside, which wallets may add or change) are exactly the expected ones. Pure.
 */
export function matchesVote(signed: VersionedTransaction, member: string, expected: BuiltVote): VoteMatch {
  const payer = signed.message.staticAccountKeys[0]?.toBase58();
  if (payer !== member) return { ok: false, reason: `This transaction is signed by ${payer ?? "nobody"}, not by the logged-in wallet ${member}.` };
  if (!signed.signatures[0] || signed.signatures[0].every((b) => b === 0)) return { ok: false, reason: "The wallet didn't sign the transaction." };
  // Both sides go through compile + decompile, so signer and writable flags are read the same way (the payer is always a writable signer).
  const decompiled = (tx: VersionedTransaction) => TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: expected.lookupTables }).instructions;
  let instructions: TransactionInstruction[];
  try {
    instructions = decompiled(signed);
  } catch {
    return { ok: false, reason: "The signed transaction isn't the vote Thresh built." };
  }
  const reference = decompiled(compileVote(member, signed.message.recentBlockhash, expected));
  const privileged = privilegedAccounts(reference, member);
  const signedCore = withoutBudget(instructions, privileged);
  const referenceCore = withoutBudget(reference, privileged);
  const same = JSON.stringify(signedCore) === JSON.stringify(referenceCore);
  return same ? { ok: true } : { ok: false, reason: `The signed transaction isn't the vote Thresh built.${programDiff(signedCore, referenceCore)}${lighthouseDetail(instructions, privileged)}` };
}

/** Which programs the wallet's version adds or drops (program ids are public), so a mismatch can be traced. */
function programDiff(signed: { program: string }[], reference: { program: string }[]): string {
  const added = signed.map((ix) => ix.program).filter((p) => !reference.some((r) => r.program === p));
  const missing = reference.map((ix) => ix.program).filter((p) => !signed.some((s) => s.program === p));
  const parts = [added.length ? `added ${[...new Set(added)].join(", ")}` : "", missing.length ? `missing ${[...new Set(missing)].join(", ")}` : ""].filter(Boolean);
  return parts.length ? ` (wallet's version: ${parts.join("; ")})` : " (same programs, different accounts or data)";
}

/** An account's flags as a Lighthouse line shows them: S signer, W writable, r read-only. */
const accountFlags = (k: { isSigner: boolean; isWritable: boolean }) => (k.isSigner ? "S" : "") + (k.isWritable ? "W" : "") || "r";

/** The Lighthouse instructions that were not accepted: variant and account flags (public data), so a refusal can be traced. */
function lighthouseDetail(instructions: TransactionInstruction[], privileged: ReadonlySet<string>): string {
  const refused = instructions.filter((ix) => ix.programId.toBase58() === LIGHTHOUSE_PROGRAM_ID && !isWalletAdded(ix, privileged));
  if (!refused.length) return "";
  const shown = refused.map((ix) => `variant ${ix.data[0] ?? "none"} [${ix.keys.map(accountFlags).join(",")}]`);
  return ` Lighthouse: ${shown.join("; ")}.`;
}

/** What a member sees when the wallet's own safety check (Lighthouse) refused the transaction at send. */
export const SAFETY_CHECK_LINE = "Your wallet's safety check failed: something changed between its preview and sending. Nothing was sent. Try again.";

/** The log line Solana prints when the Lighthouse program fails (not when it runs and passes). */
const LIGHTHOUSE_FAILED_LINE = new RegExp(`Program ${LIGHTHOUSE_PROGRAM_ID} failed`);

/** Whether a refused send's logs show the Lighthouse program failing: the wallet's safety check, not the vote, refused it. Pure. */
export function lighthouseRefused(logs: readonly string[]): boolean {
  return logs.some((line) => LIGHTHOUSE_FAILED_LINE.test(line));
}

/**
 * One line for the server log when Lighthouse refused a send: each Lighthouse instruction of the signed transaction with its
 * position, variant, data (hex) and account flags. Public data only: no signatures, no serialized transaction. Pure.
 */
export function lighthouseSendLog(action: string, proposal: number, signed: VersionedTransaction, tables: AddressLookupTableAccount[]): string {
  let instructions: TransactionInstruction[];
  try {
    instructions = TransactionMessage.decompile(signed.message, { addressLookupTableAccounts: tables }).instructions;
  } catch {
    return `lighthouse refused: action=${action} proposal=${proposal} instructions unreadable`;
  }
  const shown = instructions.flatMap((ix, position) =>
    ix.programId.toBase58() === LIGHTHOUSE_PROGRAM_ID
      ? [`{position:${position} variant:${ix.data[0] ?? "none"} data:${Buffer.from(ix.data).toString("hex")} keys:[${ix.keys.map((k) => `${k.pubkey.toBase58()}:${accountFlags(k)}`).join(",")}]}`]
      : [],
  );
  return `lighthouse refused: action=${action} proposal=${proposal} instructions=[${shown.join(" ")}]`;
}

const withoutBudget = (instructions: TransactionInstruction[], privileged: ReadonlySet<string>) =>
  instructions
    .filter((ix) => !isWalletAdded(ix, privileged))
    .map((ix) => ({ program: ix.programId.toBase58(), keys: ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]), data: Buffer.from(ix.data).toString("base64") }));
