import * as multisig from "@sqds/multisig";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { deriveSquadsProposal, deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { MAX_MEMO_BYTES, draftMemo } from "@/features/vote-drafts/domain/draft-memo";
import { MAX_TRANSACTION_BYTES, MEMO_PROGRAM_ID, buildDraftTransaction, proposalAddress, vaultAddress } from "@/features/vote-drafts/data/squads-chain";

const DEMO = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const DEMO_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const DESTINATION = "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx";
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";

const plan = (memo: string) => ({ multisig: DEMO, transactionIndex: 7, vaultIndex: 0, destination: DESTINATION, lamports: 9_000_000, memo });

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
