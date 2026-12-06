import { ComputeBudgetProgram, Keypair, PublicKey, SendTransactionError, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import { describe, expect, it, vi } from "vitest";

import { loadSuggestion, prepareCreate, submitCreate, type CreateChain, type CreateDeps } from "@/features/vote-drafts/application/create-proposal";
import { PENDING_EXPIRY_MS, settlePending } from "@/features/vote-drafts/application/draft-vote";
import { DraftTransactionError } from "@/features/vote-drafts/data/draft-errors";
import { createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";
import { memoryDraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import { MAX_TRANSACTION_BYTES, buildMemberCreateTransaction, sendFailure, type DraftPlan, type SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import { SAFETY_CHECK_LINE } from "@/features/vote-drafts/data/vote-chain";
import { builtFrom, matchesVote, transactionSignature } from "@/features/vote-drafts/data/vote-chain";
import type { DecodedMultisigState } from "@/features/treasury/data/solana/squads";
import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";
import { USDC } from "@/features/vote-drafts/domain/swap-plan";
import {
  CREATE_HEADROOM_BYTES,
  CREATE_LOGGED_OUT_LINE,
  CREATE_NOT_MEMBER_LINE,
  CREATE_NO_PROPOSE_LINE,
  PREPARED_TTL_MS,
  STALE_INDEX_LINE,
  SUGGESTION_CLOSED_LINE,
} from "@/features/vote-drafts/domain/vote-suggestion";

import { CHECK_MULTISIG, fakeJupiter, recordedAlt, type QuoteAnswer } from "../jupiter-fixtures";

/** Level 1 (brief, 2026-12-06): a member with Propose turns Thresh's suggestion into a Squads proposal with their own wallet. */
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";
const LIGHTHOUSE = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
const NOW = Date.parse("2026-12-06T10:00:00Z");
const member = Keypair.generate();
const voter = Keypair.generate();
const other = Keypair.generate();

type Options = { quotes?: QuoteAnswer; held?: bigint; storedAmount?: bigint };

async function setup(options: Options = {}) {
  const state: DecodedMultisigState = {
    threshold: 2,
    transactionIndex: 4,
    staleTransactionIndex: 0,
    rentCollector: null,
    members: [
      { key: member.publicKey.toBase58(), permissions: 1 },
      { key: voter.publicKey.toBase58(), permissions: 2 | 4 },
      { key: other.publicKey.toBase58(), permissions: 7 },
    ],
  };
  const store = memoryDraftStore();
  const row = await store.suggest({
    treasuryId: "t1",
    ruleId: "r1",
    multisig: CHECK_MULTISIG,
    suggestion: {
      ruleText: "Keep at least 30% in stablecoins",
      now: "20.1%",
      sell: { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: (options.storedAmount ?? BigInt(10_000_000)).toString() },
      buy: { mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: "590000" },
      memo: "Thresh draft: Keep at least 30% in stablecoins broke: 20.1%. Sells 0.01 SOL for ~0.59 USDC (Jupiter quote 2026-12-04 14:07 UTC).",
      quotedAt: Date.parse("2026-12-04T14:07:31Z"),
    },
  });
  const jupiter = createJupiterClient({ fetch: fakeJupiter(options.quotes ?? "ok").fetch });
  const quote = vi.spyOn(jupiter, "quote");
  const built: DraftPlan[] = [];
  const chain: CreateChain = {
    reader: {
      readMultisig: vi.fn(async () => ({ ...state })),
      tokenBalance: vi.fn(async () => options.held ?? BigInt(15_000_000)),
      lookupTables: vi.fn(async () => [recordedAlt()]),
    },
    jupiter,
    simulateVault: vi.fn(async () => ({ ok: true, error: null, logs: [], unitsConsumed: 150_000 })),
    build: vi.fn(async (plan: DraftPlan, wallet: string) => {
      built.push(plan);
      const transaction = buildMemberCreateTransaction(plan, new PublicKey(wallet), BLOCKHASH, 70_000);
      return { transaction, simulation: { ok: true, error: null, logs: [], unitsConsumed: 57_343 }, costLamports: 7_325_280, bytes: transaction.serialize().length };
    }),
    send: vi.fn(async () => "sig-create"),
    confirm: vi.fn(async () => {}),
    decode: (base64) => VersionedTransaction.deserialize(Buffer.from(base64, "base64")),
    expected: builtFrom,
    matches: matchesVote,
  };
  let now = NOW;
  const deps: CreateDeps = { store, chain: () => chain, now: () => now };
  return { deps, chain, store, state, row: row!, quote, built, advance: (ms: number) => (now += ms) };
}

/** The prepared transaction as the member's wallet returns it: optionally changed (with the same payer and blockhash), signed. */
function signAs(base64: string, signer: Keypair, change: (ixs: TransactionInstruction[]) => TransactionInstruction[] = (ixs) => ixs): string {
  const tx = VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  const ixs = change(TransactionMessage.decompile(tx.message).instructions);
  const signed = new VersionedTransaction(new TransactionMessage({ payerKey: signer.publicKey, recentBlockhash: tx.message.recentBlockhash, instructions: ixs }).compileToV0Message());
  signed.sign([signer]);
  return Buffer.from(signed.serialize()).toString("base64");
}

const assertion = (account: PublicKey) => new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: account, isSigner: false, isWritable: false }], data: Buffer.from([6, ...new Array(36).fill(1)]) });
const wallet = member.publicKey.toBase58();
const signatureOf = (base64: string) => transactionSignature(VersionedTransaction.deserialize(Buffer.from(base64, "base64")))!;

describe("who may create a suggested proposal (Propose only)", () => {
  it("a member with Propose may; Vote and Execute alone are not enough; the reasons are in words", async () => {
    const { deps, row } = await setup();
    expect((await loadSuggestion(deps, row.id, wallet))?.create).toEqual({ allowed: true });
    expect((await loadSuggestion(deps, row.id, voter.publicKey.toBase58()))?.create).toEqual({ allowed: false, reason: CREATE_NO_PROPOSE_LINE });
    expect((await loadSuggestion(deps, row.id, Keypair.generate().publicKey.toBase58()))?.create).toEqual({ allowed: false, reason: CREATE_NOT_MEMBER_LINE });
    expect((await loadSuggestion(deps, row.id, null))?.create).toEqual({ allowed: false, reason: `${CREATE_LOGGED_OUT_LINE}.` });
  });

  it("refuses to prepare for anyone else, and for a closed suggestion", async () => {
    const { deps, row, store, chain } = await setup();
    expect(await prepareCreate(deps, row.id, voter.publicKey.toBase58())).toEqual({ ok: false, error: CREATE_NO_PROPOSE_LINE });
    await store.closeSuggestions("t1", ["r1"]);
    expect(await prepareCreate(deps, row.id, wallet)).toEqual({ ok: false, error: SUGGESTION_CLOSED_LINE });
    expect(chain.build).not.toHaveBeenCalled();
  });
});

describe("prepareCreate: a fresh quote, the member as creator and rent payer, the next index, headroom", () => {
  it("builds vault_transaction_create + proposal_create for the member at transaction index + 1, and saves it for that wallet", async () => {
    const { deps, row, store, built } = await setup();
    const result = await prepareCreate(deps, row.id, wallet);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const p = result.data;
    expect(p.transactionIndex).toBe(5);
    expect(built[0]).toMatchObject({ multisig: CHECK_MULTISIG, transactionIndex: 5, vaultIndex: 0, action: { kind: "swap" } });
    expect(p.summary).toBe("Create proposal #5 on Squad DYyp…meL8 (mainnet)");
    expect(p.does).toMatch(/^Swap inside the vault: sell 0\.01 SOL for ~[\d.]+ USDC \(at least [\d.]+ USDC, Jupiter quote 2026-12-06 10:00 UTC\)\.$/);
    expect(p.cost).toBe("Creating this costs about 0.00732528 SOL from your wallet (a deposit Squads holds for the proposal, plus the network fee).");
    expect(p.feePayer).toBe(wallet);

    const tx = VersionedTransaction.deserialize(Buffer.from(p.transaction, "base64"));
    expect(tx.message.staticAccountKeys[0].toBase58()).toBe(wallet);
    const [budget, create, proposal] = TransactionMessage.decompile(tx.message).instructions;
    expect(budget.programId.equals(ComputeBudgetProgram.programId)).toBe(true);
    const [transactionPda] = multisig.getTransactionPda({ multisigPda: new PublicKey(CHECK_MULTISIG), index: BigInt(5) });
    const [proposalPda] = multisig.getProposalPda({ multisigPda: new PublicKey(CHECK_MULTISIG), transactionIndex: BigInt(5) });
    // vault_transaction_create: multisig, transaction, creator, rent payer; proposal_create: multisig, proposal, creator, rent payer.
    expect(create.keys.slice(1, 4).map((k) => k.pubkey.toBase58())).toEqual([transactionPda.toBase58(), wallet, wallet]);
    expect(proposal.keys.slice(1, 4).map((k) => k.pubkey.toBase58())).toEqual([proposalPda.toBase58(), wallet, wallet]);
    expect(p.bytes).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES - CREATE_HEADROOM_BYTES);

    expect(store.rows[0].prepared).toEqual({ member: wallet, transactionIndex: 5, transaction: p.transaction, expiresAt: NOW + PREPARED_TTL_MS });
  });

  it("quotes again now, for the stored sale capped at 90% of what the vault holds now", async () => {
    const { deps, row, quote } = await setup({ storedAmount: BigInt(20_000_000), held: BigInt(15_000_000) });
    await prepareCreate(deps, row.id, wallet);
    expect(quote).toHaveBeenCalled();
    expect(quote.mock.calls[0][0]).toMatchObject({ outputMint: USDC.mint, amount: BigInt(13_500_000) });
  });

  it("when no route fits, says so in words and saves nothing to sign", async () => {
    const { deps, row, store, chain } = await setup({ quotes: "high_impact" });
    const result = await prepareCreate(deps, row.id, wallet);
    expect(result.ok === false && result.error).toMatch(/^No swap route fits one transaction right now \(.*over the 3% limit.*\), so there is nothing to create\./);
    expect(chain.build).not.toHaveBeenCalled();
    expect(store.rows[0].prepared).toBeNull();
  });
});

describe("submitCreate: only the transaction built for this member, at the index it was built for", () => {
  async function prepared(options: Options = {}) {
    const ctx = await setup(options);
    const result = await prepareCreate(ctx.deps, ctx.row.id, wallet);
    if (!result.ok) throw new Error(result.error);
    return { ...ctx, prepared: result.data };
  }

  it("accepts it signed with the wallet's compute budget and allowed Lighthouse additions, sends it, and records the member's draft", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    const signed = signAs(p.transaction, member, (ixs) => [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }), ...ixs, assertion(member.publicKey), assertion(member.publicKey)]);
    const signature = signatureOf(signed);
    // The row is pending with the signature before the transaction leaves the server.
    vi.mocked(chain.send).mockImplementationOnce(async () => {
      expect(store.rows[0]).toMatchObject({ status: "pending", transactionIndex: 5, signature, createdBy: wallet });
      return signature;
    });
    const result = await submitCreate(deps, row.id, wallet, signed);
    expect(result).toEqual({ ok: true, data: { draftId: row.id, signature, explorerUrl: `https://explorer.solana.com/tx/${signature}`, path: `/t//votes/${row.id}` } });
    expect(chain.send).toHaveBeenCalledOnce();
    expect(store.rows[0]).toMatchObject({ status: "submitted", transactionIndex: 5, signature, createdBy: wallet, prepared: null });
  });

  it("refuses any other change: an added transfer out of the member's wallet", async () => {
    const { deps, row, chain, prepared: p } = await prepared();
    const signed = signAs(p.transaction, member, (ixs) => [...ixs, SystemProgram.transfer({ fromPubkey: member.publicKey, toPubkey: other.publicKey, lamports: 1 })]);
    const result = await submitCreate(deps, row.id, wallet, signed);
    expect(result.ok === false && result.error).toContain("isn't the proposal Thresh built for you");
    expect(chain.send).not.toHaveBeenCalled();
  });

  it("refuses a Lighthouse instruction that isn't an assertion", async () => {
    const { deps, row, chain, prepared: p } = await prepared();
    const write = new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: member.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([0, 1]) });
    const result = await submitCreate(deps, row.id, wallet, signAs(p.transaction, member, (ixs) => [...ixs, write]));
    expect(result.ok).toBe(false);
    expect(chain.send).not.toHaveBeenCalled();
  });

  it("refuses a transaction prepared for another wallet", async () => {
    const { deps, row, chain, prepared: p } = await prepared();
    const result = await submitCreate(deps, row.id, other.publicKey.toBase58(), signAs(p.transaction, other));
    expect(result).toEqual({ ok: false, error: "This transaction was prepared for another wallet. Review again.", rebuild: true });
    expect(chain.send).not.toHaveBeenCalled();
  });

  it("stale index: someone created another proposal first; fails cleanly, sends nothing, and asks for a rebuild", async () => {
    const { deps, row, store, chain, state, prepared: p } = await prepared();
    state.transactionIndex = 5;
    const result = await submitCreate(deps, row.id, wallet, signAs(p.transaction, member));
    expect(result).toEqual({ ok: false, error: STALE_INDEX_LINE, rebuild: true });
    expect(chain.send).not.toHaveBeenCalled();
    expect(store.rows[0]).toMatchObject({ status: "suggested", prepared: null });
    // The rebuild is at the new next index.
    const again = await prepareCreate(deps, row.id, wallet);
    expect(again.ok && again.data.transactionIndex).toBe(6);
  });

  it("an expired review asks for a rebuild", async () => {
    const { deps, row, chain, advance, prepared: p } = await prepared();
    advance(PREPARED_TTL_MS + 1);
    expect(await submitCreate(deps, row.id, wallet, signAs(p.transaction, member))).toEqual({ ok: false, error: "The review expired. Review again.", rebuild: true });
    expect(chain.send).not.toHaveBeenCalled();
  });

  /** What sendRawTransaction throws when the node answers with an error (preflight / simulation refused it). */
  const refusal = (message: string) => new SendTransactionError({ action: "simulate", signature: "", transactionMessage: message, logs: ["Program log: Error: x failed"] });
  /** A chain whose send fails as the server's does (sendFailure) on this error. */
  const failSendWith = (chain: CreateChain, error: unknown) => vi.mocked(chain.send).mockImplementationOnce(async (tx) => Promise.reject(sendFailure(error, transactionSignature(tx))));
  /** settlePending as the Rules tab and the next draft run it, with what the chain says of the saved signature. */
  function settle(store: CreateDeps["store"], now: number, status: "ok" | "failed" | null, extra: Partial<SquadsReader> = {}) {
    const reader = { signatureStatus: vi.fn(async () => status), readProposal: vi.fn(async () => null), ...extra } as unknown as SquadsReader;
    const pending = (store as ReturnType<typeof memoryDraftStore>).rows.find((r) => r.status === "pending");
    if (!pending || pending.transactionIndex === null || pending.proposalPda === null) throw new Error("no pending row");
    const draft = { ...pending, transactionIndex: pending.transactionIndex, proposalPda: pending.proposalPda };
    return { reader, outcome: settlePending({ reader, store: store as ReturnType<typeof memoryDraftStore>, now: () => now }, draft) };
  }

  it("names a Lighthouse refusal as the safety check, keeps its logs for Details, and logs the instruction on the server", async () => {
    const { deps, row, chain, prepared: p } = await prepared();
    const logs = ["Program L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95 invoke [2]", "Program L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95 failed: custom program error: 0x1902"];
    failSendWith(chain, new SendTransactionError({ action: "simulate", signature: "", transactionMessage: "Transaction simulation failed: Error processing Instruction 2", logs }));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await submitCreate(deps, row.id, wallet, signAs(p.transaction, member));
    expect(result).toMatchObject({ ok: false, error: SAFETY_CHECK_LINE, rebuild: true, logs });
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("lighthouse refused: action=create proposal="));
    spy.mockRestore();
  });

  it("a definite preflight failure (the node answered with an error) leaves the rule's suggestion as it was", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    failSendWith(chain, refusal("Transaction simulation failed: Error processing Instruction 1"));
    const result = await submitCreate(deps, row.id, wallet, signAs(p.transaction, member));
    expect(result).toEqual({ ok: false, error: "Solana refused the proposal: Program log: Error: x failed. Review again.", rebuild: true });
    expect(store.rows[0]).toMatchObject({ status: "suggested", transactionIndex: null, signature: null, createdBy: null, prepared: null });
  });

  it("any other error the RPC answers with (an internal error) is not a refusal: the row stays pending with its signature", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    const signed = signAs(p.transaction, member);
    failSendWith(chain, new SendTransactionError({ action: "simulate", signature: "", transactionMessage: "Internal error" }));
    const result = await submitCreate(deps, row.id, wallet, signed);
    expect(result.ok === false && "rebuild" in result).toBe(false);
    expect(store.rows[0]).toMatchObject({ status: "pending", signature: signatureOf(signed), createdBy: wallet });
  });

  it("a signature the node rejects is a definite failure", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    failSendWith(chain, refusal("Transaction signature verification failure"));
    expect(await submitCreate(deps, row.id, wallet, signAs(p.transaction, member))).toMatchObject({ ok: false, rebuild: true });
    expect(store.rows[0].status).toBe("suggested");
  });

  it("a lost response after the node accepted it: stays pending with its signature, then settles by that signature as submitted", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    const signed = signAs(p.transaction, member);
    const signature = signatureOf(signed);
    failSendWith(chain, new TypeError("fetch failed"));
    const result = await submitCreate(deps, row.id, wallet, signed);
    expect(result).toEqual({ ok: false, error: `The proposal was sent but not confirmed yet (${signature}). It is tracked: check the Rules tab again in a minute.` });
    expect(store.rows[0]).toMatchObject({ status: "pending", transactionIndex: 5, signature, createdBy: wallet });
    // No second create for the same suggestion while it is pending.
    expect(await submitCreate(deps, row.id, wallet, signed)).toMatchObject({ ok: false });
    expect(chain.send).toHaveBeenCalledOnce();

    const { reader, outcome } = settle(store, NOW + 20_000, "ok");
    expect(await outcome).toBe("landed");
    expect(reader.signatureStatus).toHaveBeenCalledWith(signature);
    expect(store.rows[0]).toMatchObject({ status: "submitted", signature, createdBy: wallet });
  });

  it("an 'already processed' answer is not a failure: that transaction is on chain, so the row stays pending", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    failSendWith(chain, refusal("Transaction simulation failed: This transaction has already been processed"));
    const result = await submitCreate(deps, row.id, wallet, signAs(p.transaction, member));
    expect(result.ok === false && "rebuild" in result).toBe(false);
    expect(store.rows[0].status).toBe("pending");
  });

  it("a signature that never lands: pending while its blockhash may land, back to suggested once it has expired", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    failSendWith(chain, new TypeError("fetch failed"));
    await submitCreate(deps, row.id, wallet, signAs(p.transaction, member));
    expect(await settle(store, NOW + PREPARED_TTL_MS + 60_000, null).outcome).toBe("in_flight");
    expect(store.rows[0].status).toBe("pending");
    expect(await settle(store, NOW + PREPARED_TTL_MS + PENDING_EXPIRY_MS + 1, null).outcome).toBe("failed");
    expect(store.rows[0]).toMatchObject({ status: "suggested", transactionIndex: null, proposalPda: null, signature: null, createdBy: null });
  });

  it("a different transaction the same member made at the reserved index (e.g. in the Squads app) is not recorded as this suggestion: back to suggested", async () => {
    const { deps, row, store, chain, prepared: p } = await prepared();
    failSendWith(chain, new TypeError("fetch failed"));
    await submitCreate(deps, row.id, wallet, signAs(p.transaction, member));
    const elsewhere = { readProposal: vi.fn(async () => ({ status: "Active" as const, approvals: 0, rejections: 0 })), transactionCreator: vi.fn(async () => wallet) };
    expect(await settle(store, NOW + 30_000, null, elsewhere).outcome).toBe("in_flight");
    expect(store.rows[0].status).toBe("pending");
    expect(await settle(store, NOW + PREPARED_TTL_MS + PENDING_EXPIRY_MS + 1, null, elsewhere).outcome).toBe("failed");
    expect(store.rows[0]).toMatchObject({ status: "suggested", transactionIndex: null, signature: null, createdBy: null });
  });

  it("a late settle of failed attempt A after retry B was claimed is superseded: B's signature survives and B settles as submitted", async () => {
    const { deps, row, store, chain, prepared: a } = await prepared();
    // A: claimed, then its answer is lost (pending with A's signature); the snapshot is what a slow settle read.
    const signedA = signAs(a.transaction, member);
    failSendWith(chain, new TypeError("fetch failed"));
    await submitCreate(deps, row.id, wallet, signedA);
    const pendingA = { ...store.rows[0], transactionIndex: 5, proposalPda: store.rows[0].proposalPda! };
    // A fails on chain: back to suggested.
    expect(await settle(store, NOW + 10_000, "failed").outcome).toBe("failed");
    // B: prepared again (a fresh blockhash, so a new signature) and claimed; its answer is lost too.
    vi.mocked(chain.build).mockImplementationOnce(async (plan: DraftPlan, w: string) => {
      const transaction = buildMemberCreateTransaction(plan, new PublicKey(w), "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi", 70_000);
      return { transaction, simulation: { ok: true, error: null, logs: [], unitsConsumed: 57_343 }, costLamports: 7_325_280, bytes: transaction.serialize().length };
    });
    const b = await prepareCreate(deps, row.id, wallet);
    if (!b.ok) throw new Error(b.error);
    const signedB = signAs(b.data.transaction, member);
    failSendWith(chain, new TypeError("fetch failed"));
    await submitCreate(deps, row.id, wallet, signedB);
    expect(signatureOf(signedB)).not.toBe(signatureOf(signedA));
    expect(store.rows[0]).toMatchObject({ status: "pending", signature: signatureOf(signedB) });

    // The late settle for A (it read A's row before B was claimed): failed, and also "ok", both write nothing.
    const lateReader = (status: "ok" | "failed") => ({ signatureStatus: vi.fn(async () => status) }) as unknown as SquadsReader;
    expect(await settlePending({ reader: lateReader("failed"), store, now: () => NOW + 20_000 }, pendingA)).toBe("superseded");
    expect(await settlePending({ reader: lateReader("ok"), store, now: () => NOW + 20_000 }, pendingA)).toBe("superseded");
    expect(store.rows[0]).toMatchObject({ status: "pending", signature: signatureOf(signedB), createdBy: wallet });

    expect(await settle(store, NOW + 30_000, "ok").outcome).toBe("landed");
    expect(store.rows[0]).toMatchObject({ status: "submitted", signature: signatureOf(signedB) });
  });

  it("a create that failed on chain (confirmed with an error) returns to suggested; one not confirmed in time stays pending", async () => {
    const failed = await prepared();
    vi.mocked(failed.chain.confirm).mockRejectedValueOnce(new DraftTransactionError("transaction failed on chain: {}", "s", "failed"));
    const result = await submitCreate(failed.deps, failed.row.id, wallet, signAs(failed.prepared.transaction, member));
    expect(result).toEqual({ ok: false, error: "The proposal failed on chain (transaction failed on chain: {}). Review again.", rebuild: true });
    expect(failed.store.rows[0].status).toBe("suggested");

    const slow = await prepared();
    vi.mocked(slow.chain.confirm).mockRejectedValueOnce(new DraftTransactionError("sent, but not confirmed yet.", "s", "unknown"));
    await submitCreate(slow.deps, slow.row.id, wallet, signAs(slow.prepared.transaction, member));
    expect(slow.store.rows[0]).toMatchObject({ status: "pending", signature: expect.any(String) });
  });
});
