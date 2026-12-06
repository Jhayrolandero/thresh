import * as multisig from "@sqds/multisig";
import { Keypair, PublicKey, type Connection, type VersionedTransaction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { deriveSquadsProposal, deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { MAX_MEMO_BYTES, draftMemo } from "@/features/vote-drafts/domain/draft-memo";
import type { JupiterInstruction } from "@/features/vote-drafts/data/jupiter-client";
import {
  BUFFER_CHUNK_BYTES,
  MAX_TRANSACTION_BYTES,
  MEMO_PROGRAM_ID,
  buildBufferedDraft,
  buildDraftTransaction,
  buildMemberCreateTransaction,
  createUnitsFor,
  CREATE_COMPUTE_UNITS,
  draftTransactionSize as oneCreateSize,
  fitsMemberCreate,
  measureMemberCreate,
  memberCreateSize,
  draftTransactionSize,
  fitsOneTransaction,
  MAX_TRANSACTION_ACCOUNTS,
  executeTransactionShape,
  messageKeys,
  simulateVaultMessage,
  proposalAddress,
  transactionBufferAddress,
  vaultAddress,
  type DraftPlan,
} from "@/features/vote-drafts/data/squads-chain";
import { swapMemo } from "@/features/vote-drafts/domain/draft-memo";

import { CHECK_MULTISIG, CHECK_VAULT, jupiterFixture, recordedAlt } from "../jupiter-fixtures";

const DEMO = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const DEMO_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const DESTINATION = "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx";
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";

const plan = (memo: string): DraftPlan => ({ multisig: DEMO, transactionIndex: 7, vaultIndex: 0, memo, action: { kind: "transfer", destination: DESTINATION, lamports: 9_000_000 } });

/** The recorded swap instructions for the check vault (test/fixtures/jupiter, 2026-12-04): setup, swap, cleanup. */
function recordedSwap(extraAccounts = 0): JupiterInstruction[] {
  const recorded = jupiterFixture("swap-instructions-sol-usdc") as { setupInstructions: JupiterInstruction[]; swapInstruction: JupiterInstruction; cleanupInstruction: JupiterInstruction };
  const extra = Array.from({ length: extraAccounts }, () => ({ pubkey: Keypair.generate().publicKey.toBase58(), isSigner: false, isWritable: false }));
  const swap = { ...recorded.swapInstruction, accounts: [...recorded.swapInstruction.accounts, ...extra] };
  return [...recorded.setupInstructions, swap, recorded.cleanupInstruction];
}

const SWAP_MEMO = swapMemo("Keep at least 30% in stablecoins", "20.1%", { sell: "0.003762 SOL", receive: "0.24764 USDC", quotedAt: "2026-12-04 14:07 UTC" });
const swapPlan = (extraAccounts = 0): DraftPlan => ({
  multisig: CHECK_MULTISIG,
  transactionIndex: 2,
  vaultIndex: 0,
  memo: SWAP_MEMO,
  action: { kind: "swap", instructions: recordedSwap(extraAccounts), lookupTables: [recordedAlt()] },
});

type VaultMessage = {
  accountKeys: PublicKey[];
  instructions: { programIdIndex: number; data: Uint8Array }[];
  addressTableLookups: { accountKey: PublicKey; writableIndexes: number[]; readonlyIndexes: number[] }[];
};
/** The vault transaction message inside a create instruction (after the discriminator, vault index, ephemeral signers and the length prefix). */
const innerMessage = (data: Uint8Array): VaultMessage => multisig.types.transactionMessageBeet.deserialize(Buffer.from(data.subarray(8 + 2 + 4)))[0] as unknown as VaultMessage;
const innerKeys = (message: VaultMessage) =>
  messageKeys(
    message.accountKeys.map((k) => k.toBase58()),
    message.addressTableLookups.map((l) => ({ key: l.accountKey.toBase58(), writable: [...l.writableIndexes], readonly: [...l.readonlyIndexes] })),
    [recordedAlt()],
  );

describe("Squads addresses", () => {
  it("our derivation matches the SDK and the devnet demo vault", () => {
    expect(vaultAddress(DEMO)).toBe(DEMO_VAULT);
    expect(deriveSquadsVault(DEMO)).toBe(DEMO_VAULT);
    for (const index of [1, 2, 300, 70_000]) expect(deriveSquadsProposal(DEMO, index)).toBe(proposalAddress(DEMO, index));
  });

  it("derives the proposal the draft-check made on devnet (index 2, 2026-12-04)", () => {
    expect(deriveSquadsProposal(DEMO, 2)).toBe("EAr1y18QWx2Xeeo6Tw5C98HLw8sXNmkEyY9rEpM3NeMF");
  });
});

describe("buildDraftTransaction", () => {
  const proposer = Keypair.generate();

  it("creates the vault transaction, then its proposal, signed by the proposer alone", () => {
    const tx = buildDraftTransaction(plan("Thresh draft: test broke: SOL 55%"), proposer.publicKey, BLOCKHASH);
    const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
    expect(tx.message.header.numRequiredSignatures).toBe(1);
    expect(keys[0]).toBe(proposer.publicKey.toBase58());
    const programs = tx.message.compiledInstructions.map((ix) => keys[ix.programIdIndex]);
    expect(programs).toEqual([multisig.PROGRAM_ID.toBase58(), multisig.PROGRAM_ID.toBase58()]);
    const [create, propose] = tx.message.compiledInstructions;
    expect(Buffer.from(create.data.subarray(0, 8))).toEqual(Buffer.from(multisig.generated.vaultTransactionCreateInstructionDiscriminator));
    expect(Buffer.from(propose.data.subarray(0, 8))).toEqual(Buffer.from(multisig.generated.proposalCreateInstructionDiscriminator));
    expect(keys).toContain(deriveSquadsProposal(DEMO, 7));
    // draft: false, so members can vote at once (last byte of ProposalCreateArgs).
    expect(propose.data.at(-1)).toBe(0);
  });

  it("wraps a transfer out of vault 0 and a Memo with the reason", () => {
    const memo = "Thresh draft: test broke: SOL 55%";
    const tx = buildDraftTransaction(plan(memo), proposer.publicKey, BLOCKHASH);
    const [vaultMessage] = multisig.types.transactionMessageBeet.deserialize(Buffer.from(tx.message.compiledInstructions[0].data.subarray(8 + 2 + 4)));
    const inner = vaultMessage.accountKeys.map((k: PublicKey) => k.toBase58());
    expect(inner[0]).toBe(DEMO_VAULT);
    expect(inner).toContain(DESTINATION);
    expect(inner).toContain(MEMO_PROGRAM_ID);
    const memoIx = vaultMessage.instructions.find((ix: { programIdIndex: number }) => inner[ix.programIdIndex] === MEMO_PROGRAM_ID);
    expect(Buffer.from(memoIx!.data).toString("utf8")).toBe(memo);
  });

  it("fits one Solana transaction with the longest memo", () => {
    const memo = draftMemo("ü".repeat(500), "SOL 100%");
    expect(new TextEncoder().encode(memo).length).toBeGreaterThan(MAX_MEMO_BYTES - 4);
    const tx = buildDraftTransaction(plan(memo), proposer.publicKey, BLOCKHASH);
    tx.sign([proposer]);
    expect(tx.serialize().length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
  });
});

describe("a swap inside the vault (recorded Jupiter route, 2026-12-04)", () => {
  const proposer = Keypair.generate();

  it("puts setup, swap, cleanup and the Memo in the vault message, with Jupiter's lookup table", () => {
    const tx = buildDraftTransaction(swapPlan(), proposer.publicKey, BLOCKHASH);
    const message = innerMessage(tx.message.compiledInstructions[0].data);
    expect(message.accountKeys[0].toBase58()).toBe(CHECK_VAULT);
    expect(message.addressTableLookups.map((l) => l.accountKey.toBase58())).toEqual([recordedAlt().key]);
    const keys = innerKeys(message);
    expect(message.instructions.map((ix) => keys[ix.programIdIndex])).toEqual([
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      "11111111111111111111111111111111",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      MEMO_PROGRAM_ID,
    ]);
    const memo = message.instructions.at(-1)!;
    expect(Buffer.from(memo.data).toString("utf8")).toBe(SWAP_MEMO);
  });

  it("fits one transaction, signed", () => {
    expect(fitsOneTransaction(swapPlan())).toBe(true);
    const tx = buildDraftTransaction(swapPlan(), proposer.publicKey, BLOCKHASH);
    tx.sign([proposer]);
    expect(tx.serialize().length).toBe(draftTransactionSize(swapPlan()));
    expect(tx.serialize().length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
  });

  it("a route too big for one transaction is sent through a Squads transaction buffer, each transaction within the limit (synthetic: 14 extra accounts)", () => {
    const big: DraftPlan = { ...swapPlan(14), buffered: true };
    expect(fitsOneTransaction(big)).toBe(false);
    const txs = buildBufferedDraft(big, proposer.publicKey, BLOCKHASH, 0);
    expect(txs.length).toBeGreaterThanOrEqual(3);
    for (const tx of txs) {
      tx.sign([proposer]);
      expect(tx.serialize().length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
      expect(tx.message.header.numRequiredSignatures).toBe(1);
    }
    const keysOf = (i: number) => txs[i].message.staticAccountKeys.map((k) => k.toBase58());
    expect(keysOf(0)).toContain(transactionBufferAddress(CHECK_MULTISIG, proposer.publicKey.toBase58(), 0));
    const discriminator = (i: number, at = 0) => Buffer.from(txs[i].message.compiledInstructions[at].data.subarray(0, 8));
    expect(discriminator(0)).toEqual(Buffer.from(multisig.generated.transactionBufferCreateInstructionDiscriminator));
    for (let i = 1; i < txs.length - 1; i++) expect(discriminator(i)).toEqual(Buffer.from(multisig.generated.transactionBufferExtendInstructionDiscriminator));
    const last = txs.length - 1;
    expect(discriminator(last, 0)).toEqual(Buffer.from(multisig.generated.vaultTransactionCreateFromBufferInstructionDiscriminator));
    expect(discriminator(last, 1)).toEqual(Buffer.from(multisig.generated.proposalCreateInstructionDiscriminator));
    expect(BUFFER_CHUNK_BYTES).toBeLessThan(MAX_TRANSACTION_BYTES);
  });
});

describe("messageKeys", () => {
  it("lists static keys, then every table's writable lookups, then every table's read-only lookups", () => {
    const tables = [
      { key: "A", addresses: ["a0", "a1", "a2"] },
      { key: "B", addresses: ["b0", "b1"] },
    ];
    expect(
      messageKeys(
        ["s0", "s1"],
        [
          { key: "A", writable: [2], readonly: [0] },
          { key: "B", writable: [1], readonly: [0] },
        ],
        tables,
      ),
    ).toEqual(["s0", "s1", "a2", "b1", "a0", "b0"]);
  });
});

describe("simulateVaultMessage: Thresh pays the fee, the vault signs its own instructions", () => {
  const payer = Keypair.generate().publicKey;
  function fakeConnection() {
    const sent: VersionedTransaction[] = [];
    const connection = {
      simulateTransaction: async (tx: VersionedTransaction) => {
        sent.push(tx);
        return { context: { slot: 1 }, value: { err: null, logs: [], unitsConsumed: 1, accounts: null, returnData: null } };
      },
    } as unknown as Pick<Connection, "simulateTransaction">;
    return { connection, sent };
  }

  it("simulates with the funded key as fee payer, so a vault with no SOL can still swap a token", async () => {
    const { connection, sent } = fakeConnection();
    const result = await simulateVaultMessage(connection, swapPlan(), payer);
    expect(result.ok).toBe(true);
    const keys = sent[0].message.staticAccountKeys.map((k) => k.toBase58());
    expect(keys[0]).toBe(payer.toBase58());
    // The vault is the second signer: its instructions still need its signature, as when the Squads program signs for it.
    expect(sent[0].message.header.numRequiredSignatures).toBe(2);
    expect(keys[1]).toBe(CHECK_VAULT);
  });

  it("throws for a message too big to simulate as one transaction, without calling the node", async () => {
    const { connection, sent } = fakeConnection();
    await expect(async () => simulateVaultMessage(connection, swapPlan(40), payer)).rejects.toThrow(/too big/);
    expect(sent).toHaveLength(0);
  });
});

describe("executeTransactionShape: what members must send to execute the vote", () => {
  it("the recorded route executes within Solana's limits", () => {
    const shape = executeTransactionShape(swapPlan());
    expect(shape.bytes).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
    expect(shape.accounts).toBeLessThanOrEqual(MAX_TRANSACTION_ACCOUNTS);
  });

  it("a route with too many accounts does not, even though a buffer could create it (synthetic: 70 extra accounts)", () => {
    expect(executeTransactionShape(swapPlan(70)).accounts).toBeGreaterThan(MAX_TRANSACTION_ACCOUNTS);
  });
});

describe("a member's create (Level 1)", () => {
  const member = Keypair.generate().publicKey;

  it("sets a compute unit limit, then creates the vault transaction and proposal with the member as creator and rent payer", () => {
    const tx = buildMemberCreateTransaction(swapPlan(), member, BLOCKHASH, 70_000);
    const keys = tx.message.staticAccountKeys;
    expect(keys[0].equals(member)).toBe(true);
    expect(tx.message.compiledInstructions).toHaveLength(3);
    const [budget, create, proposal] = tx.message.compiledInstructions;
    expect(keys[budget.programIdIndex].toBase58()).toBe("ComputeBudget111111111111111111111111111111");
    expect(keys[create.accountKeyIndexes[2]].equals(member) && keys[create.accountKeyIndexes[3]].equals(member)).toBe(true);
    expect(keys[proposal.accountKeyIndexes[2]].equals(member) && keys[proposal.accountKeyIndexes[3]].equals(member)).toBe(true);
    expect(keys[proposal.accountKeyIndexes[1]].toBase58()).toBe(deriveSquadsProposal(CHECK_MULTISIG, 2));
  });

  it("measures its size with the budget instruction, and fits only with the headroom left free", () => {
    const size = memberCreateSize(swapPlan());
    expect(size).toBeGreaterThan(oneCreateSize(swapPlan()));
    expect(fitsMemberCreate(swapPlan(), 0)).toBe(size <= MAX_TRANSACTION_BYTES);
    expect(fitsMemberCreate(swapPlan(), MAX_TRANSACTION_BYTES - size)).toBe(true);
    expect(fitsMemberCreate(swapPlan(), MAX_TRANSACTION_BYTES - size + 1)).toBe(false);
  });

  it("asks for the measured compute units + 20%, never more than the default", () => {
    expect(createUnitsFor(57_343)).toBe(68_812);
    expect(createUnitsFor(null)).toBe(CREATE_COMPUTE_UNITS);
    expect(createUnitsFor(10_000_000)).toBe(CREATE_COMPUTE_UNITS);
  });

  it("measures what the member pays: the two new accounts' rent from the simulation, plus the message fee; sends nothing", async () => {
    const calls: unknown[] = [];
    const connection = {
      getLatestBlockhash: async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 1 }),
      simulateTransaction: async (_tx: VersionedTransaction, config: unknown) => {
        calls.push(config);
        return { context: { slot: 1 }, value: { err: null, logs: [], unitsConsumed: 57_343, accounts: [{ lamports: 5_000_000 }, { lamports: 2_320_280 }] } };
      },
      getFeeForMessage: async () => ({ context: { slot: 1 }, value: 5_000 }),
    } as unknown as Pick<Connection, "getLatestBlockhash" | "simulateTransaction" | "getFeeForMessage">;
    const measured = await measureMemberCreate(connection, swapPlan(), member);
    expect(measured.costLamports).toBe(7_325_280);
    expect(measured.simulation).toMatchObject({ ok: true, unitsConsumed: 57_343 });
    expect(calls[0]).toMatchObject({ sigVerify: false, replaceRecentBlockhash: true });
    expect(measured.bytes).toBe(measured.transaction.serialize().length);
  });
});
