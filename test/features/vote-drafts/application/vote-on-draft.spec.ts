import { readFileSync } from "node:fs";

import * as multisig from "@sqds/multisig";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { loadVote, prepareVote, submitVote, VoteSendError, type VoteChain, type VoteDeps } from "@/features/vote-drafts/application/vote-on-draft";
import type { DraftWithTreasury } from "@/features/vote-drafts/data/squad-draft-repository";
import { SAFETY_CHECK_LINE, compileVote, matchesVote, type VoteChainState, type VoteInput } from "@/features/vote-drafts/data/vote-chain";

const MULTISIG = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const DRAFT_ID = "2b7c9a51-0d2e-4f43-9b8a-5c1d2e3f4a5b";
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";
const member = Keypair.generate();
const outsider = Keypair.generate();
const proposer = Keypair.generate();

const found: DraftWithTreasury = {
  draft: { id: DRAFT_ID, ruleId: null, treasuryId: "t1", multisig: MULTISIG, transactionIndex: 12, proposalPda: "pda", signature: "draftsig", status: "submitted", createdAt: new Date(0), suggestion: null, createdBy: null, prepared: null },
  treasury: { id: "t1", address: VAULT, network: "devnet", multisigAddress: MULTISIG },
};

const state = (over: Partial<VoteChainState> = {}): VoteChainState => ({
  multisig: { threshold: 2, transactionIndex: 12, staleTransactionIndex: 0, rentCollector: null, members: [{ key: proposer.publicKey.toBase58(), permissions: 1 }, { key: member.publicKey.toBase58(), permissions: 7 }] },
  proposal: { status: "Active", approvedBy: [], rejectedBy: [], cancelledBy: [] },
  effect: { transfers: [{ lamports: 9_000_000, to: "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx" }], memo: "Thresh draft: Keep SOL under 40% broke: SOL 55%", otherInstructions: 0 },
  ...over,
});

/** A chain with real building and matching, a fixed blockhash, and sends recorded instead of made. */
function harness(chainState = state(), draftRow: DraftWithTreasury = found, latest: { id: string } | null = { id: DRAFT_ID }) {
  const sent: VersionedTransaction[] = [];
  const instructions = async (input: VoteInput) => {
    const multisigPda = new PublicKey(input.multisig);
    const args = { multisigPda, transactionIndex: BigInt(input.transactionIndex), member: new PublicKey(input.member) };
    const build = { approve: multisig.instructions.proposalApprove, reject: multisig.instructions.proposalReject, cancel: multisig.instructions.proposalCancelV2 };
    return { instructions: [build[input.action as keyof typeof build](args)], lookupTables: [] };
  };
  const chain: VoteChain = {
    read: vi.fn(async () => chainState),
    instructions: vi.fn(instructions),
    compile: async (wallet, built) => compileVote(wallet, BLOCKHASH, built),
    simulate: vi.fn(async () => ({ ok: true, error: null, logs: ["Program log: ok"], unitsConsumed: 31_204 })),
    sendAndConfirm: vi.fn(async (tx: VersionedTransaction) => {
      sent.push(tx);
      return "votesig";
    }),
    matches: matchesVote,
    decode: (base64) => VersionedTransaction.deserialize(Buffer.from(base64, "base64")),
  };
  const latestSubmittedForRule = vi.fn(async () => latest);
  const deps: VoteDeps = { drafts: { getWithTreasury: async (id) => (id === DRAFT_ID ? draftRow : null), latestSubmittedForRule }, chain: () => chain };
  return { deps, chain, sent, latestSubmittedForRule };
}

/** What the wallet does in the browser: sign the prepared transaction with its own key. */
const signWith = (signer: Keypair, base64: string) => {
  const tx = VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  tx.sign([signer]);
  return Buffer.from(tx.serialize()).toString("base64");
};

describe("loadVote", () => {
  it("reads the vote on chain with what the logged-in wallet may do", async () => {
    const view = await loadVote(harness().deps, DRAFT_ID, member.publicKey.toBase58());
    expect(view).toMatchObject({
      draftId: DRAFT_ID,
      network: "devnet",
      vault: VAULT,
      transactionIndex: 12,
      threshold: 2,
      effect: "Send 0.009 SOL out of the vault to AQLX…5dQx",
      explorerUrl: "https://explorer.solana.com/tx/draftsig?cluster=devnet",
      squadsUrl: null,
      rights: { approve: { allowed: true }, reject: { allowed: true }, execute: { allowed: false } },
    });
  });

  it("null for a draft Thresh didn't make; logged out, every action asks for a member wallet", async () => {
    expect(await loadVote(harness().deps, "00000000-0000-4000-8000-000000000000", null)).toBeNull();
    const view = await loadVote(harness().deps, DRAFT_ID, null);
    expect(view?.rights.approve).toEqual({ allowed: false, reason: "Log in with a member wallet to vote." });
  });

  it("says whether the wallet is a member (any permission) and whether the squad refunds deposits (its rentCollector)", async () => {
    const m = member.publicKey.toBase58();
    expect(await loadVote(harness().deps, DRAFT_ID, m)).toMatchObject({ member: true, depositRefunds: "off" });
    expect(await loadVote(harness().deps, DRAFT_ID, proposer.publicKey.toBase58())).toMatchObject({ member: true });
    expect(await loadVote(harness().deps, DRAFT_ID, outsider.publicKey.toBase58())).toMatchObject({ member: false });
    expect(await loadVote(harness().deps, DRAFT_ID, null)).toMatchObject({ member: false });
    const refunding = state();
    const view = await loadVote(harness({ ...refunding, multisig: { ...refunding.multisig!, rentCollector: VAULT } }).deps, DRAFT_ID, m);
    expect(view?.depositRefunds).toBe("on");
    expect((await loadVote(harness(state({ multisig: null })).deps, DRAFT_ID, m))?.depositRefunds).toBe("unknown");
  });

  it("names the network when the Squad isn't found there", async () => {
    const view = await loadVote(harness(state({ multisig: null })).deps, DRAFT_ID, member.publicKey.toBase58());
    expect(view?.rights.approve).toMatchObject({ allowed: false, reason: expect.stringContaining("No Squads multisig was found on devnet") });
  });
});

describe("prepareVote", () => {
  it("builds and simulates the unsigned approve for the logged-in member, who pays the fee", async () => {
    const h = harness();
    const result = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve");
    if (!result.ok) throw new Error(result.error);
    expect(result.data).toMatchObject({ action: "approve", feePayer: member.publicKey.toBase58(), summary: "Approve proposal #12 of Squad 3dnr…LTzc on devnet", simulation: { ok: true, unitsConsumed: 31_204, logs: [] } });
    const tx = VersionedTransaction.deserialize(Buffer.from(result.data.transaction, "base64"));
    expect(tx.message.staticAccountKeys[0].toBase58()).toBe(member.publicKey.toBase58());
    expect(tx.signatures[0].every((b) => b === 0)).toBe(true);
    expect(h.chain.simulate).toHaveBeenCalledTimes(1);
  });

  it("refuses before building: logged out, not a member, Thresh's propose-only key, or execute before the threshold", async () => {
    const h = harness();
    expect(await prepareVote(h.deps, DRAFT_ID, null, "approve")).toEqual({ ok: false, error: "Log in with a member wallet to vote." });
    expect(await prepareVote(h.deps, DRAFT_ID, outsider.publicKey.toBase58(), "approve")).toMatchObject({ ok: false, error: expect.stringContaining("isn't a member") });
    expect(await prepareVote(h.deps, DRAFT_ID, proposer.publicKey.toBase58(), "approve")).toMatchObject({ ok: false, error: expect.stringContaining("without Vote permission") });
    expect(await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "execute")).toMatchObject({ ok: false, error: expect.stringContaining("once 2 members approve") });
    expect(h.chain.instructions).not.toHaveBeenCalled();
  });

  it("cancel: builds and simulates the unsigned cancel of an Approved proposal; refused while it is Active", async () => {
    const approved = state({ proposal: { status: "Approved", approvedBy: [member.publicKey.toBase58()], rejectedBy: [], cancelledBy: [] } });
    const h = harness(approved);
    const result = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "cancel");
    if (!result.ok) throw new Error(result.error);
    expect(result.data).toMatchObject({ action: "cancel", feePayer: member.publicKey.toBase58(), summary: "Cancel proposal #12 of Squad 3dnr…LTzc on devnet", simulation: { ok: true } });
    expect(h.chain.simulate).toHaveBeenCalledTimes(1);
    const active = harness();
    expect(await prepareVote(active.deps, DRAFT_ID, member.publicKey.toBase58(), "cancel")).toEqual({ ok: false, error: "Only an approved proposal can be cancelled (it is Active)." });
    expect(active.chain.instructions).not.toHaveBeenCalled();
  });

  it("shows a failed simulation with its last logs", async () => {
    const h = harness();
    vi.mocked(h.chain.simulate).mockResolvedValueOnce({ ok: false, error: '{"InstructionError":[0,{"Custom":6004}]}', logs: Array.from({ length: 12 }, (_, i) => `log ${i}`), unitsConsumed: 5000 });
    const result = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "reject");
    expect(result).toMatchObject({ ok: true, data: { simulation: { ok: false, logs: ["log 4", "log 5", "log 6", "log 7", "log 8", "log 9", "log 10", "log 11"] } } });
  });
});

describe("submitVote", () => {
  it("sends the vote the logged-in wallet signed and returns its Explorer link", async () => {
    const h = harness();
    const prepared = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve");
    if (!prepared.ok) throw new Error(prepared.error);
    const result = await submitVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve", signWith(member, prepared.data.transaction));
    expect(result).toEqual({ ok: true, data: { signature: "votesig", explorerUrl: "https://explorer.solana.com/tx/votesig?cluster=devnet" } });
    expect(h.sent).toHaveLength(1);
  });

  it("refuses a transaction signed by a wallet other than the session's, and sends nothing", async () => {
    const h = harness();
    // The outsider builds and signs their own approve, then posts it under the member's session.
    const own = compileVote(outsider.publicKey.toBase58(), BLOCKHASH, await h.chain.instructions({ action: "approve", multisig: MULTISIG, transactionIndex: 12, member: outsider.publicKey.toBase58() }));
    const result = await submitVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve", signWith(outsider, Buffer.from(own.serialize()).toString("base64")));
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("not by the logged-in wallet") });
    expect(h.sent).toHaveLength(0);
  });

  it("refuses a signed reject posted as an approve", async () => {
    const h = harness();
    const prepared = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "reject");
    if (!prepared.ok) throw new Error(prepared.error);
    expect(await submitVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve", signWith(member, prepared.data.transaction))).toMatchObject({ ok: false });
    expect(h.sent).toHaveLength(0);
  });

  it("names a Lighthouse refusal as the safety check, keeps its logs for Details, and logs the instruction on the server", async () => {
    const h = harness();
    const logs = ["Program L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95 invoke [2]", "Program L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95 failed: custom program error: 0x1902"];
    vi.mocked(h.chain.sendAndConfirm).mockRejectedValueOnce(new VoteSendError("Solana refused the vote: custom program error: 0x1902.", logs));
    const prepared = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve");
    if (!prepared.ok) throw new Error(prepared.error);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await submitVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve", signWith(member, prepared.data.transaction));
    expect(result).toEqual({ ok: false, error: SAFETY_CHECK_LINE, technical: "Solana refused the vote: custom program error: 0x1902.", logs });
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("lighthouse refused: action=approve proposal=12 "));
    spy.mockRestore();
  });

  it("passes on a send failure's safe reason", async () => {
    const h = harness();
    vi.mocked(h.chain.sendAndConfirm).mockRejectedValueOnce(new VoteSendError("Solana refused the vote: AlreadyApproved."));
    const prepared = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve");
    if (!prepared.ok) throw new Error(prepared.error);
    expect(await submitVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "approve", signWith(member, prepared.data.transaction))).toEqual({ ok: false, error: "Solana refused the vote: AlreadyApproved." });
  });
});

describe("cancel: signed by the member's wallet, sent only if it is the cancel built", () => {
  const approved = () => state({ proposal: { status: "Approved", approvedBy: [member.publicKey.toBase58()], rejectedBy: [], cancelledBy: [] } });

  it("sends the signed cancel and returns its Explorer link", async () => {
    const h = harness(approved());
    const prepared = await prepareVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "cancel");
    if (!prepared.ok) throw new Error(prepared.error);
    const result = await submitVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "cancel", signWith(member, prepared.data.transaction));
    expect(result).toEqual({ ok: true, data: { signature: "votesig", explorerUrl: "https://explorer.solana.com/tx/votesig?cluster=devnet" } });
    expect(h.sent).toHaveLength(1);
  });

  it("refuses a signed reject posted as a cancel, and a member who already cancelled", async () => {
    const h = harness(approved());
    const other = harness(state({ proposal: { status: "Approved", approvedBy: [], rejectedBy: [], cancelledBy: [] } }));
    // A reject is built the same way the panel would, then posted under the cancel action.
    const rejectTx = compileVote(member.publicKey.toBase58(), BLOCKHASH, await other.chain.instructions({ action: "reject", multisig: MULTISIG, transactionIndex: 12, member: member.publicKey.toBase58() }));
    const posted = await submitVote(h.deps, DRAFT_ID, member.publicKey.toBase58(), "cancel", signWith(member, Buffer.from(rejectTx.serialize()).toString("base64")));
    expect(posted).toMatchObject({ ok: false });
    expect(h.sent).toHaveLength(0);
    const again = harness(state({ proposal: { status: "Approved", approvedBy: [], rejectedBy: [], cancelledBy: [member.publicKey.toBase58()] } }));
    expect(await prepareVote(again.deps, DRAFT_ID, member.publicKey.toBase58(), "cancel")).toEqual({ ok: false, error: "You already cancelled this proposal." });
  });

  it("loadVote rights: cancel on an Approved proposal, with the others closed", async () => {
    const view = await loadVote(harness(approved()).deps, DRAFT_ID, member.publicKey.toBase58());
    expect(view?.rights).toMatchObject({ approve: { allowed: false, reason: "You already approved." }, reject: { allowed: false }, execute: { allowed: true }, cancel: { allowed: true } });
  });
});

describe("loadVote: Make a fresh one", () => {
  const RULE_ID = "11111111-1111-4111-8111-111111111111";
  const forRule: DraftWithTreasury = { ...found, draft: { ...found.draft, ruleId: RULE_ID }, treasury: { ...found.treasury, network: "mainnet" } };
  const withStatus = (status: "Cancelled" | "Rejected" | "Approved" | "Active" | "Executed") => state({ proposal: { status, approvedBy: [], rejectedBy: [], cancelledBy: [] } });
  const view = (chainState: VoteChainState, row = forRule, latest: { id: string } | null = { id: DRAFT_ID }) => loadVote(harness(chainState, row, latest).deps, DRAFT_ID, member.publicKey.toBase58());

  it("offered when the rule's latest proposal was cancelled or rejected, with the rule id for the draft", async () => {
    for (const status of ["Cancelled", "Rejected"] as const) expect(await view(withStatus(status)), status).toMatchObject({ redraft: true, ruleId: RULE_ID });
  });

  it("not offered on devnet: drafting is mainnet only", async () => {
    const onDevnet: DraftWithTreasury = { ...forRule, treasury: { ...forRule.treasury, network: "devnet" } };
    for (const status of ["Cancelled", "Rejected"] as const) expect(await view(withStatus(status), onDevnet), status).toMatchObject({ redraft: false, ruleId: RULE_ID });
  });

  it("not offered while the proposal can still run or already ran", async () => {
    for (const status of ["Active", "Approved", "Executed"] as const) expect(await view(withStatus(status)), status).toMatchObject({ redraft: false });
  });

  it("not offered when a newer vote was drafted for the rule, or for a draft with no rule", async () => {
    expect(await view(withStatus("Cancelled"), forRule, { id: "newer-draft" })).toMatchObject({ redraft: false });
    expect(await view(withStatus("Cancelled"), forRule, null)).toMatchObject({ redraft: false });
    const noRule = harness(withStatus("Cancelled"));
    expect(await loadVote(noRule.deps, DRAFT_ID, member.publicKey.toBase58())).toMatchObject({ redraft: false, ruleId: null });
    expect(noRule.latestSubmittedForRule).not.toHaveBeenCalled();
  });

  it("a failed look-up of newer drafts hides the button but still reads the vote", async () => {
    const h = harness(withStatus("Cancelled"), forRule);
    h.latestSubmittedForRule.mockRejectedValueOnce(new Error("db down"));
    expect(await loadVote(h.deps, DRAFT_ID, member.publicKey.toBase58())).toMatchObject({ redraft: false, draftId: DRAFT_ID });
  });
});

describe("the vote path holds no key", () => {
  it("never reads Thresh's proposer secrets", () => {
    for (const path of ["application/vote-on-draft.ts", "application/server-votes.ts", "data/vote-chain.ts", "presentation/vote-actions.ts", "presentation/vote-panel.tsx", "presentation/sign-vote.ts"]) {
      const source = readFileSync(`src/features/vote-drafts/${path}`, "utf8");
      expect(source, path).not.toMatch(/THRESH_|readProposerSecret|proposerKeypair|draft-env/);
    }
  });
});
