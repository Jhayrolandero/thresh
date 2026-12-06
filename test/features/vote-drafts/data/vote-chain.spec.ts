import * as multisig from "@sqds/multisig";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, type AccountInfo } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { swapMemo } from "@/features/vote-drafts/domain/draft-memo";
import { describeEffect } from "@/features/vote-drafts/domain/vote-rights";
import type { JupiterInstruction } from "@/features/vote-drafts/data/jupiter-client";
import {
  EXECUTE_COMPUTE_UNITS,
  MAX_LOADED_ACCOUNTS_DATA_BYTES,
  MAX_TRANSACTION_BYTES,
  MEMO_PROGRAM_ID,
  chooseExecuteLimits,
  executeTransactionShape,
  lookupTableAccounts,
  proposalAddress,
  setLoadedAccountsDataSizeLimit,
  vaultInstructions,
  type DraftPlan,
} from "@/features/vote-drafts/data/squads-chain";
import {
  compileVote,
  matchesVote,
  measuredVoteInstructions,
  readVoteState,
  transactionSignature,
  voteInstructions,
  withExecuteLimits,
  type MeasuringConnection,
  type VoteConnection,
  lighthouseRefused,
  lighthouseSendLog,
} from "@/features/vote-drafts/data/vote-chain";
import { decodeBase58 } from "@/features/treasury/domain/base58";

import { CHECK_MULTISIG, jupiterFixture, recordedAlt } from "../jupiter-fixtures";

const MULTISIG = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const DESTINATION = "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx";
const INDEX = 12;
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";
const member = Keypair.generate();
const other = Keypair.generate();
const proposer = Keypair.generate();
const multisigPda = new PublicKey(MULTISIG);
const [vault] = multisig.getVaultPda({ multisigPda, index: 0 });
const [transactionPda] = multisig.getTransactionPda({ multisigPda, index: BigInt(INDEX) });

const account = (data: Buffer): AccountInfo<Buffer> => ({ data, owner: multisig.PROGRAM_ID, lamports: 1_000_000, executable: false, rentEpoch: 0 });

/** The devnet stand-in vote as stored on chain: a transfer out of vault 0, then the memo. */
function vaultTransactionAccount(): AccountInfo<Buffer> {
  const [data] = multisig.accounts.VaultTransaction.fromArgs({
    multisig: multisigPda,
    creator: proposer.publicKey,
    index: INDEX,
    bump: 255,
    vaultIndex: 0,
    vaultBump: 255,
    ephemeralSignerBumps: new Uint8Array(),
    message: {
      numSigners: 1,
      numWritableSigners: 1,
      numWritableNonSigners: 1,
      accountKeys: [vault, new PublicKey(DESTINATION), SystemProgram.programId, new PublicKey(MEMO_PROGRAM_ID)],
      instructions: [
        { programIdIndex: 2, accountIndexes: Uint8Array.from([0, 1]), data: Uint8Array.from(SystemProgram.transfer({ fromPubkey: vault, toPubkey: new PublicKey(DESTINATION), lamports: 9_000_000 }).data) },
        { programIdIndex: 3, accountIndexes: new Uint8Array(), data: new TextEncoder().encode("Thresh draft: Keep SOL under 40% broke: SOL 55%") },
      ],
      addressTableLookups: [],
    },
  }).serialize();
  return account(data);
}

function multisigAccount(): AccountInfo<Buffer> {
  const [data] = multisig.accounts.Multisig.fromArgs({
    createKey: Keypair.generate().publicKey,
    configAuthority: PublicKey.default,
    threshold: 2,
    timeLock: 0,
    transactionIndex: INDEX,
    staleTransactionIndex: 0,
    rentCollector: null,
    bump: 255,
    members: [
      { key: proposer.publicKey, permissions: { mask: 1 } },
      { key: member.publicKey, permissions: { mask: 7 } },
      { key: other.publicKey, permissions: { mask: 7 } },
    ],
  }).serialize();
  return account(data);
}

function proposalAccount(): AccountInfo<Buffer> {
  const [data] = multisig.accounts.Proposal.fromArgs({
    multisig: multisigPda,
    transactionIndex: INDEX,
    status: { __kind: "Active", timestamp: 1_764_000_000 },
    bump: 255,
    approved: [other.publicKey],
    rejected: [],
    cancelled: [],
  }).serialize();
  return account(data);
}

/** A connection that knows these three accounts and nothing else; it never sends. */
function fakeConnection(): VoteConnection {
  const accounts = new Map<string, AccountInfo<Buffer>>([
    [MULTISIG, multisigAccount()],
    [proposalAddress(MULTISIG, INDEX), proposalAccount()],
    [transactionPda.toBase58(), vaultTransactionAccount()],
  ]);
  return {
    getAccountInfo: (async (key: PublicKey) => accounts.get(key.toBase58()) ?? null) as VoteConnection["getAccountInfo"],
    getMultipleAccountsInfo: (async (keys: PublicKey[]) => keys.map((k) => accounts.get(k.toBase58()) ?? null)) as VoteConnection["getMultipleAccountsInfo"],
    getAddressLookupTable: (async () => ({ context: { slot: 0 }, value: null })) as VoteConnection["getAddressLookupTable"],
  };
}

const input = (action: "approve" | "reject" | "execute" | "cancel", wallet = member.publicKey.toBase58()) => ({ action, multisig: MULTISIG, transactionIndex: INDEX, member: wallet });

describe("readVoteState (mocked connection)", () => {
  it("reads the Squad, who approved, and what the vault transaction does", async () => {
    const state = await readVoteState(fakeConnection(), MULTISIG, INDEX);
    expect(state.multisig).toMatchObject({ threshold: 2, transactionIndex: INDEX, staleTransactionIndex: 0 });
    expect(state.multisig?.members).toContainEqual({ key: member.publicKey.toBase58(), permissions: 7 });
    expect(state.proposal).toEqual({ status: "Active", approvedBy: [other.publicKey.toBase58()], rejectedBy: [], cancelledBy: [] });
    expect(state.effect).toEqual({ transfers: [{ lamports: 9_000_000, to: DESTINATION }], memo: "Thresh draft: Keep SOL under 40% broke: SOL 55%", otherInstructions: 0 });
  });

  it("reads who cancelled", async () => {
    const [data] = multisig.accounts.Proposal.fromArgs({
      multisig: multisigPda,
      transactionIndex: INDEX,
      status: { __kind: "Approved", timestamp: 1_764_000_000 },
      bump: 255,
      approved: [other.publicKey, member.publicKey],
      rejected: [],
      cancelled: [member.publicKey],
    }).serialize();
    const connection = fakeConnection();
    const base = connection.getMultipleAccountsInfo;
    connection.getMultipleAccountsInfo = (async (keys: PublicKey[], config?: unknown) => {
      const found = await base(keys, config as never);
      return found.map((info, i) => (keys[i].toBase58() === proposalAddress(MULTISIG, INDEX) ? account(data) : info));
    }) as VoteConnection["getMultipleAccountsInfo"];
    expect((await readVoteState(connection, MULTISIG, INDEX)).proposal).toEqual({ status: "Approved", approvedBy: [other.publicKey.toBase58(), member.publicKey.toBase58()], rejectedBy: [], cancelledBy: [member.publicKey.toBase58()] });
  });

  it("leaves missing accounts as null", async () => {
    const state = await readVoteState(fakeConnection(), MULTISIG, INDEX + 1);
    expect(state.proposal).toBeNull();
    expect(state.effect).toBeNull();
  });
});

describe("vote transactions (built for the member, unsigned)", () => {
  it("approve and reject: one Squads instruction, the member signs and pays", async () => {
    for (const action of ["approve", "reject"] as const) {
      const built = await voteInstructions(fakeConnection(), input(action));
      const sdk = (action === "approve" ? multisig.instructions.proposalApprove : multisig.instructions.proposalReject)({ multisigPda, transactionIndex: BigInt(INDEX), member: member.publicKey });
      expect(built.instructions).toHaveLength(1);
      expect(built.instructions[0].data).toEqual(sdk.data);
      expect(built.instructions[0].keys.map((k) => k.pubkey.toBase58())).toEqual(sdk.keys.map((k) => k.pubkey.toBase58()));
      const tx = compileVote(member.publicKey.toBase58(), BLOCKHASH, built);
      expect(tx.message.staticAccountKeys[0].toBase58()).toBe(member.publicKey.toBase58());
      expect(tx.message.header.numRequiredSignatures).toBe(1);
      expect(tx.signatures[0].every((b) => b === 0)).toBe(true);
    }
  });

  it("cancel: one proposal_cancel_v2 instruction (it can grow the proposal account), the member signs and pays", async () => {
    const built = await voteInstructions(fakeConnection(), input("cancel"));
    const sdk = multisig.instructions.proposalCancelV2({ multisigPda, transactionIndex: BigInt(INDEX), member: member.publicKey });
    expect(built.instructions).toHaveLength(1);
    expect(built.instructions[0].programId.equals(multisig.PROGRAM_ID)).toBe(true);
    expect(built.instructions[0].data).toEqual(sdk.data);
    expect(built.instructions[0].keys.map((k) => k.pubkey.toBase58())).toEqual([MULTISIG, member.publicKey.toBase58(), proposalAddress(MULTISIG, INDEX), SystemProgram.programId.toBase58()]);
    const tx = compileVote(member.publicKey.toBase58(), BLOCKHASH, built);
    expect(tx.message.staticAccountKeys[0].toBase58()).toBe(member.publicKey.toBase58());
    expect(tx.message.header.numRequiredSignatures).toBe(1);
  });

  it("execute: a compute limit, then vault_transaction_execute with the vault message's accounts", async () => {
    const built = await voteInstructions(fakeConnection(), input("execute"));
    expect(built.instructions).toHaveLength(2);
    expect(built.instructions[0].programId.equals(ComputeBudgetProgram.programId)).toBe(true);
    expect(built.instructions[0].data).toEqual(ComputeBudgetProgram.setComputeUnitLimit({ units: EXECUTE_COMPUTE_UNITS }).data);
    const execute = built.instructions[1];
    expect(execute.programId.equals(multisig.PROGRAM_ID)).toBe(true);
    const keys = execute.keys.map((k) => k.pubkey.toBase58());
    expect(keys).toEqual(expect.arrayContaining([MULTISIG, transactionPda.toBase58(), proposalAddress(MULTISIG, INDEX), member.publicKey.toBase58(), vault.toBase58(), DESTINATION]));
    const tx = compileVote(member.publicKey.toBase58(), BLOCKHASH, built);
    expect(tx.message.staticAccountKeys[0].toBase58()).toBe(member.publicKey.toBase58());
    expect(tx.serialize().length).toBeLessThanOrEqual(1232);
  });
});

describe("execute of a mainnet swap vote (recorded Jupiter route with its lookup table, 2026-12-04)", () => {
  const recorded = jupiterFixture("swap-instructions-sol-usdc") as { setupInstructions: JupiterInstruction[]; swapInstruction: JupiterInstruction; cleanupInstruction: JupiterInstruction };
  const memo = swapMemo("Keep at least 30% in stablecoins", "20.1%", { sell: "0.003762 SOL", receive: "0.24764 USDC", quotedAt: "2026-12-04 14:07 UTC" });
  const plan: DraftPlan = {
    multisig: CHECK_MULTISIG,
    transactionIndex: 2,
    vaultIndex: 0,
    memo,
    action: { kind: "swap", instructions: [...recorded.setupInstructions, recorded.swapInstruction, recorded.cleanupInstruction], lookupTables: [recordedAlt()] },
  };
  const checkPda = new PublicKey(CHECK_MULTISIG);
  const [checkVault] = multisig.getVaultPda({ multisigPda: checkPda, index: 0 });
  const [checkTransaction] = multisig.getTransactionPda({ multisigPda: checkPda, index: BigInt(2) });
  const tables = lookupTableAccounts([recordedAlt()]);

  /** The vault transaction as Squads stores it: the vault message compiled against the route's lookup table. */
  function storedSwap(): AccountInfo<Buffer> {
    const bytes = multisig.utils.transactionMessageToMultisigTransactionMessageBytes({
      message: new TransactionMessage({ payerKey: checkVault, recentBlockhash: BLOCKHASH, instructions: vaultInstructions(plan) }),
      addressLookupTableAccounts: tables,
      vaultPda: checkVault,
    });
    const [m] = multisig.types.transactionMessageBeet.deserialize(Buffer.from(bytes));
    const [data] = multisig.accounts.VaultTransaction.fromArgs({
      multisig: checkPda,
      creator: proposer.publicKey,
      index: 2,
      bump: 255,
      vaultIndex: 0,
      vaultBump: 255,
      ephemeralSignerBumps: new Uint8Array(),
      message: {
        numSigners: m.numSigners,
        numWritableSigners: m.numWritableSigners,
        numWritableNonSigners: m.numWritableNonSigners,
        accountKeys: m.accountKeys,
        instructions: m.instructions.map((ix) => ({ programIdIndex: ix.programIdIndex, accountIndexes: Uint8Array.from(ix.accountIndexes), data: Uint8Array.from(ix.data) })),
        addressTableLookups: m.addressTableLookups.map((l) => ({ accountKey: l.accountKey, writableIndexes: Uint8Array.from(l.writableIndexes), readonlyIndexes: Uint8Array.from(l.readonlyIndexes) })),
      },
    }).serialize();
    return account(data);
  }

  const connection: VoteConnection = {
    getAccountInfo: (async (key: PublicKey) => (key.equals(checkTransaction) ? storedSwap() : null)) as VoteConnection["getAccountInfo"],
    getMultipleAccountsInfo: (async (keys: PublicKey[]) => keys.map((k) => (k.equals(checkTransaction) ? storedSwap() : null))) as VoteConnection["getMultipleAccountsInfo"],
    getAddressLookupTable: (async (key: PublicKey) => ({ context: { slot: 0 }, value: tables.find((t) => t.key.equals(key)) ?? null })) as VoteConnection["getAddressLookupTable"],
  };

  it("builds with the route's lookup table and fits one transaction, the same size drafting checked", async () => {
    const built = await voteInstructions(connection, { action: "execute", multisig: CHECK_MULTISIG, transactionIndex: 2, member: member.publicKey.toBase58() });
    expect(built.lookupTables.map((t) => t.key.toBase58())).toEqual([recordedAlt().key]);
    const tx = compileVote(member.publicKey.toBase58(), BLOCKHASH, built);
    expect(tx.serialize().length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
    // The size probe counts both budget limits: it equals the tightened execute (any limit values encode to the same size).
    const tight = withExecuteLimits(built, { units: 216_022, loadedBytes: 8_322_846 });
    const bytes = compileVote(member.publicKey.toBase58(), BLOCKHASH, tight).serialize().length;
    expect(bytes).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
    expect(executeTransactionShape(plan).bytes).toBe(bytes);
    const signed = compileVote(member.publicKey.toBase58(), BLOCKHASH, built);
    signed.sign([member]);
    expect(matchesVote(signed, member.publicKey.toBase58(), built)).toEqual({ ok: true });
  });

  it("reads the swap back in words from its memo, resolving the lookup table", async () => {
    const state = await readVoteState(connection, CHECK_MULTISIG, 2);
    expect(state.effect?.memo).toBe(memo);
    expect(describeEffect(state.effect, (a) => a)).toBe("Swap inside the vault: sell 0.003762 SOL for ~0.24764 USDC (Jupiter quote 2026-12-04 14:07 UTC)");
  });
});

describe("execute budget limits (Phantom needs explicit compute unit and loaded-data limits to simulate)", () => {
  const measure = { ok: true, unitsConsumed: 180_018, loadedAccountsDataSize: 6_935_705 };

  it("chooses each measured number plus 20% (the mainnet proposal 3 execute, 2026-12-06)", () => {
    expect(chooseExecuteLimits(measure)).toEqual({ units: 216_022, loadedBytes: 8_322_846 });
  });

  it("caps the data size at 64 MiB and the compute units at the generous limit", () => {
    expect(chooseExecuteLimits({ ...measure, loadedAccountsDataSize: 60_000_000 })?.loadedBytes).toBe(MAX_LOADED_ACCOUNTS_DATA_BYTES);
    expect(MAX_LOADED_ACCOUNTS_DATA_BYTES).toBe(67_108_864);
    expect(chooseExecuteLimits({ ...measure, unitsConsumed: 1_300_000 })?.units).toBe(EXECUTE_COMPUTE_UNITS);
  });

  it("chooses nothing when the simulation failed or lacks a number", () => {
    expect(chooseExecuteLimits({ ...measure, ok: false })).toBeNull();
    expect(chooseExecuteLimits({ ...measure, unitsConsumed: null })).toBeNull();
    expect(chooseExecuteLimits({ ...measure, loadedAccountsDataSize: null })).toBeNull();
    expect(chooseExecuteLimits({ ...measure, loadedAccountsDataSize: 0 })).toBeNull();
    expect(chooseExecuteLimits({ ...measure, unitsConsumed: Number.NaN })).toBeNull();
  });

  it("encodes SetLoadedAccountsDataSizeLimit as discriminator 4 then a u32 LE", () => {
    const ix = setLoadedAccountsDataSizeLimit(8_322_846);
    expect(ix.programId.equals(ComputeBudgetProgram.programId)).toBe(true);
    expect(ix.keys).toEqual([]);
    expect([...ix.data]).toEqual([4, 30, 255, 126, 0]);
    expect([...setLoadedAccountsDataSizeLimit(MAX_LOADED_ACCOUNTS_DATA_BYTES).data]).toEqual([4, 0, 0, 0, 4]);
  });

  /** A connection whose simulateTransaction answers with this value (and counts calls). */
  const measuring = (value: object | Error) => {
    const calls: unknown[] = [];
    const connection = {
      ...fakeConnection(),
      simulateTransaction: async (tx: unknown) => {
        calls.push(tx);
        if (value instanceof Error) throw value;
        return { context: { slot: 1 }, value };
      },
    } as unknown as MeasuringConnection;
    return { connection, calls };
  };
  const memberKey = member.publicKey.toBase58();
  const dataLimit = (data: Uint8Array) => Buffer.from(data).readUInt32LE(1);

  it("execute: both limits first, then vault_transaction_execute, simulated once", async () => {
    const { connection, calls } = measuring({ err: null, logs: [], unitsConsumed: 180_018, loadedAccountsDataSize: 6_935_705 });
    const built = await measuredVoteInstructions(connection, input("execute"));
    expect(calls).toHaveLength(1);
    expect(built.instructions).toHaveLength(3);
    expect(built.instructions[0].data).toEqual(ComputeBudgetProgram.setComputeUnitLimit({ units: 216_022 }).data);
    expect(built.instructions[1].programId.equals(ComputeBudgetProgram.programId)).toBe(true);
    expect(dataLimit(built.instructions[1].data)).toBe(8_322_846);
    expect(built.instructions[2].programId.equals(multisig.PROGRAM_ID)).toBe(true);
    expect(compileVote(memberKey, BLOCKHASH, built).serialize().length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
  });

  it("keeps the generous limits (1.4M units, no data limit) when the simulation errors, lacks numbers or throws", async () => {
    const generous = await voteInstructions(fakeConnection(), input("execute"));
    const failures = [
      { err: { InstructionError: [0, "Custom"] }, logs: [], unitsConsumed: 1, loadedAccountsDataSize: 1 },
      { err: null, logs: [], unitsConsumed: 180_018 },
      { err: null, logs: [], loadedAccountsDataSize: 6_935_705 },
      new Error("rpc down"),
    ];
    for (const failure of failures) {
      const built = await measuredVoteInstructions(measuring(failure).connection, input("execute"));
      expect(built.instructions).toHaveLength(2);
      expect(built.instructions[0].data).toEqual(generous.instructions[0].data);
      expect(built.instructions[1].data).toEqual(generous.instructions[1].data);
    }
  });

  it("approve, reject and cancel are not measured", async () => {
    for (const action of ["approve", "reject", "cancel"] as const) {
      const { connection, calls } = measuring({ err: null, logs: [], unitsConsumed: 1, loadedAccountsDataSize: 1 });
      expect((await measuredVoteInstructions(connection, input(action))).instructions).toHaveLength(1);
      expect(calls).toHaveLength(0);
    }
  });

  it("matchesVote accepts the tightened execute against a generous or tightened expectation, either way round", async () => {
    const generous = await voteInstructions(fakeConnection(), input("execute"));
    const tight = withExecuteLimits(generous, { units: 216_022, loadedBytes: 8_322_846 });
    const signedBy = (built: typeof generous) => {
      const tx = compileVote(memberKey, BLOCKHASH, built);
      tx.sign([member]);
      return tx;
    };
    expect(matchesVote(signedBy(tight), memberKey, tight)).toEqual({ ok: true });
    expect(matchesVote(signedBy(tight), memberKey, generous)).toEqual({ ok: true });
    expect(matchesVote(signedBy(generous), memberKey, tight)).toEqual({ ok: true });
  });
});

describe("matchesVote", () => {
  const signedBy = (signer: Keypair, built: Awaited<ReturnType<typeof voteInstructions>>) => {
    const tx = compileVote(signer.publicKey.toBase58(), BLOCKHASH, built);
    tx.sign([signer]);
    return tx;
  };

  it("accepts the vote that was built, signed by the logged-in wallet", async () => {
    const built = await voteInstructions(fakeConnection(), input("approve"));
    expect(matchesVote(signedBy(member, built), member.publicKey.toBase58(), built)).toEqual({ ok: true });
  });

  it("cancel: accepts the built cancel signed by the member, and a wallet's budget and Lighthouse additions", async () => {
    const built = await voteInstructions(fakeConnection(), input("cancel"));
    const memberKey = member.publicKey.toBase58();
    expect(matchesVote(signedBy(member, built), memberKey, built)).toEqual({ ok: true });
    const LIGHTHOUSE = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
    const assertion = new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: member.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([2, 0, 1]) });
    const walletAdded = { ...built, instructions: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }), ...built.instructions, assertion] };
    expect(matchesVote(signedBy(member, walletAdded), memberKey, built)).toEqual({ ok: true });
  });

  it("cancel: refuses an approve or reject posted as a cancel, a cancel posted as an approve, and a cancel signed by another wallet", async () => {
    const memberKey = member.publicKey.toBase58();
    const [cancel, approve, reject] = await Promise.all((["cancel", "approve", "reject"] as const).map((a) => voteInstructions(fakeConnection(), input(a))));
    expect(matchesVote(signedBy(member, approve), memberKey, cancel)).toMatchObject({ ok: false });
    expect(matchesVote(signedBy(member, reject), memberKey, cancel)).toMatchObject({ ok: false });
    expect(matchesVote(signedBy(member, cancel), memberKey, approve)).toMatchObject({ ok: false });
    const others = await voteInstructions(fakeConnection(), input("cancel", other.publicKey.toBase58()));
    expect(matchesVote(signedBy(other, others), memberKey, cancel)).toEqual({ ok: false, reason: expect.stringContaining("not by the logged-in wallet") });
  });

  it("accepts a compute budget instruction the wallet added", async () => {
    const built = await voteInstructions(fakeConnection(), input("approve"));
    const withBudget = { ...built, instructions: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }), ...built.instructions] };
    expect(matchesVote(signedBy(member, withBudget), member.publicKey.toBase58(), built)).toEqual({ ok: true });
  });

  describe("Lighthouse instructions a wallet adds (Phantom on mainnet)", () => {
    const LIGHTHOUSE = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
    const ix = (programId: string, variant: number, writable = false, signer = false) =>
      new TransactionInstruction({ programId: new PublicKey(programId), keys: [{ pubkey: other.publicKey, isSigner: signer, isWritable: writable }], data: Buffer.from([variant, 0, 1]) });
    const check = async (extra: TransactionInstruction) => {
      const built = await voteInstructions(fakeConnection(), input("approve"));
      return matchesVote(signedBy(member, { ...built, instructions: [...built.instructions, extra] }), member.publicKey.toBase58(), built);
    };

    it("accepts a read-only assertion (AssertAccountInfo, AssertSysvarClock)", async () => {
      expect(await check(ix(LIGHTHOUSE, 5))).toEqual({ ok: true });
      expect(await check(ix(LIGHTHOUSE, 15))).toEqual({ ok: true });
    });

    it("refuses MemoryWrite / MemoryClose, the CPI assertions and unknown variants", async () => {
      for (const variant of [0, 1, 16, 17, 99]) expect(await check(ix(LIGHTHOUSE, variant))).toMatchObject({ ok: false });
    });

    it("refuses an assertion with a writable or signer account, and the same data under another program", async () => {
      expect(await check(ix(LIGHTHOUSE, 5, true))).toMatchObject({ ok: false });
      expect(await check(ix(LIGHTHOUSE, 5, false, true))).toMatchObject({ ok: false });
      expect(await check(ix(other.publicKey.toBase58(), 5))).toMatchObject({ ok: false });
    });

    // Flags are per transaction: an assertion on the member (payer) or the proposal reads back as signer/writable.
    const on = (pubkey: PublicKey, variant = 2) =>
      new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE), keys: [{ pubkey, isSigner: false, isWritable: false }], data: Buffer.from([variant, 0, 1]) });

    it("accepts an assertion on the member's own wallet (signer + writable as the payer)", async () => {
      expect(await check(on(member.publicKey))).toEqual({ ok: true });
    });

    it("accepts an assertion on an account the vote itself writes (the proposal)", async () => {
      const built = await voteInstructions(fakeConnection(), input("approve"));
      const written = built.instructions[0]!.keys.find((k) => k.isWritable && !k.isSigner)!.pubkey;
      expect(await check(on(written))).toEqual({ ok: true });
    });

    it("says Lighthouse failed only when its own log line says so", () => {
      expect(lighthouseRefused([`Program ${LIGHTHOUSE} invoke [2]`, `Program ${LIGHTHOUSE} success`])).toBe(false);
      expect(lighthouseRefused([`Program ${LIGHTHOUSE} invoke [2]`, `Program ${LIGHTHOUSE} failed: custom program error: 0x1902`])).toBe(true);
      expect(lighthouseRefused(["Program SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf failed: custom program error: 0x1"])).toBe(false);
    });

    it("logs each Lighthouse instruction of the signed transaction: position, variant, data and account flags", async () => {
      const built = await voteInstructions(fakeConnection(), input("approve"));
      const signed = signedBy(member, { ...built, instructions: [...built.instructions, ix(LIGHTHOUSE, 5, true)] });
      expect(lighthouseSendLog("approve", 12, signed, [])).toBe(
        `lighthouse refused: action=approve proposal=12 instructions=[{position:1 variant:5 data:050001 keys:[${other.publicKey.toBase58()}:W]}]`,
      );
    });

    it("names the refused Lighthouse variant and flags", async () => {
      expect(await check(ix(LIGHTHOUSE, 5, true))).toMatchObject({ ok: false, reason: expect.stringContaining("Lighthouse: variant 5 [W]") });
      expect(await check(on(member.publicKey, 0))).toMatchObject({ ok: false, reason: expect.stringContaining("variant 0 [SW]") });
    });
  });

  it("refuses a transaction signed by another wallet than the session's", async () => {
    const built = await voteInstructions(fakeConnection(), input("approve", other.publicKey.toBase58()));
    const result = matchesVote(signedBy(other, built), member.publicKey.toBase58(), await voteInstructions(fakeConnection(), input("approve")));
    expect(result).toEqual({ ok: false, reason: expect.stringContaining("not by the logged-in wallet") });
  });

  it("refuses a different instruction (reject sent as approve) and an unsigned transaction", async () => {
    const approve = await voteInstructions(fakeConnection(), input("approve"));
    const reject = await voteInstructions(fakeConnection(), input("reject"));
    expect(matchesVote(signedBy(member, reject), member.publicKey.toBase58(), approve)).toEqual({ ok: false, reason: "The signed transaction isn't the vote Thresh built. (same programs, different accounts or data)" });
    expect(matchesVote(compileVote(member.publicKey.toBase58(), BLOCKHASH, approve), member.publicKey.toBase58(), approve)).toEqual({ ok: false, reason: "The wallet didn't sign the transaction." });
  });

  it("refuses an extra instruction riding along (a transfer out of the member's wallet)", async () => {
    const built = await voteInstructions(fakeConnection(), input("approve"));
    const extra = { ...built, instructions: [...built.instructions, SystemProgram.transfer({ fromPubkey: member.publicKey, toPubkey: other.publicKey, lamports: 1 })] };
    expect(matchesVote(signedBy(member, extra), member.publicKey.toBase58(), built)).toMatchObject({ ok: false });
  });
});

describe("transactionSignature", () => {
  it("is the fee payer's signature in base58 (how Solana names the transaction); null while unsigned", () => {
    const payer = Keypair.generate();
    const tx = compileVote(payer.publicKey.toBase58(), "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", { instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: payer.publicKey, lamports: 1 })], lookupTables: [] });
    expect(transactionSignature(tx)).toBeNull();
    tx.sign([payer]);
    const signature = transactionSignature(tx);
    expect(signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{86,88}$/);
    expect(Array.from(decodeBase58(signature!)!)).toEqual(Array.from(tx.signatures[0]));
  });
});
