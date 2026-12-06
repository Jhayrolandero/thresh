import { describe, expect, it, vi } from "vitest";

import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import { scriptedModel } from "./scripted-model";

import { createOnboardingSession, type OnboardingDeps, type VoteChatDeps } from "@/features/agent/application/onboarding-session";
import { DraftTransactionError } from "@/features/vote-drafts/data/draft-errors";
import type { ChatRule, VoteDraft } from "@/features/vote-drafts/domain/vote-draft";

const VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const RULE: ChatRule = { id: "r-1", text: "Keep SOL under 40%", status: "broken", now: "SOL 100%", treasury: { address: VAULT, network: "devnet" } };
const DRAFT: VoteDraft = {
  ruleId: "r-1",
  network: "devnet",
  multisig: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc",
  transactionIndex: 3,
  proposalPda: "p",
  signature: "sig",
  explorerUrl: "https://explorer.solana.com/tx/sig?cluster=devnet",
  squadsUrl: null,
  threshold: 2,
  voters: 2,
  proposal: { status: "Active", approvals: 0, rejections: 0 },
  transfer: null,
  swap: null,
  action: null,
  memo: null,
};

function session(votes: Partial<VoteChatDeps> = {}, latest = "draft a vote for the broken rule") {
  const deps: OnboardingDeps = {
    rpc: {} as OnboardingDeps["rpc"],
    getHoldings: vi.fn(),
    votes: { listRules: vi.fn(async () => [RULE]), draft: vi.fn(async () => ({ status: "already_open" as const, draft: DRAFT })), ...votes },
  };
  return { deps, s: createOnboardingSession({ latest, earlier: [VAULT] }, deps) };
}

describe("chat vote tools", () => {
  it("has no vote tools when the server did not wire them", () => {
    const s = createOnboardingSession({ latest: "hi" }, { rpc: {} as OnboardingDeps["rpc"], getHoldings: vi.fn() });
    expect(s.canDraftVotes).toBe(false);
  });

  it("lists rules only at an address the user wrote", async () => {
    const { s, deps } = session();
    expect(await s.listRules("AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx")).toHaveProperty("refused");
    expect(deps.votes?.listRules).not.toHaveBeenCalled();
    expect(await s.listRules(VAULT)).toEqual({ rules: [{ id: "r-1", text: RULE.text, status: "broken", now: "SOL 100%", network: "devnet" }] });
    expect(s.hasListedRules()).toBe(true);
  });

  it("drafts only a rule id list_rules returned, for that rule's treasury", async () => {
    const { s, deps } = session();
    expect(await s.draftVote("r-1")).toHaveProperty("refused");
    expect(deps.votes?.draft).not.toHaveBeenCalled();
    await s.listRules(VAULT);
    expect(await s.draftVote("made-up")).toHaveProperty("refused");
    const result = await s.draftVote("r-1");
    expect(deps.votes?.draft).toHaveBeenCalledWith(RULE.treasury, "r-1");
    expect(result).toMatchObject({ status: "already_open", proposal: { number: 3, status: "Active", votes: "0 of 2" } });
    expect(s.votes()).toEqual([{ status: "already_open", draft: DRAFT }]);
  });

  it("drafts at most one vote per message", async () => {
    const { s, deps } = session();
    await s.listRules(VAULT);
    await s.draftVote("r-1");
    expect(await s.draftVote("r-1")).toHaveProperty("refused");
    expect(deps.votes?.draft).toHaveBeenCalledTimes(1);
  });

  it("a suggestion (Level 1) comes back as 'Thresh suggests' words, nothing on chain, no proposal card, one per message", async () => {
    const suggestion = { suggestionId: "s-1", ruleId: "r-1", network: "mainnet" as const, multisig: "m", vault: VAULT, sell: "0.01 SOL", receive: "1.37 USDC", quotedAt: Date.UTC(2026, 11, 6, 10), memo: "memo", path: "/t/v/votes/s-1", ruleText: "r", now: "n" };
    const { s, deps } = session({ draft: vi.fn(async () => ({ status: "suggested" as const, suggestion })) });
    await s.listRules(VAULT);
    const result = await s.draftVote("r-1");
    expect(result).toMatchObject({ status: "suggested", network: "mainnet", suggests: "sell 0.01 SOL for ~1.37 USDC inside the vault (Jupiter quote 2026-12-06 10:00 UTC)" });
    expect((result as { note: string }).note).toContain("A member with Propose permission creates it");
    expect((result as { note: string }).note).toContain('never that Thresh drafted');
    expect(s.votes()).toEqual([]);
    expect(await s.draftVote("r-1")).toHaveProperty("refused");
    expect(deps.votes?.draft).toHaveBeenCalledTimes(1);
  });

  it("an open suggestion asked for again says it is already suggested", async () => {
    const suggestion = { suggestionId: "s-1", ruleId: "r-1", network: "mainnet" as const, multisig: "m", vault: VAULT, sell: "0.01 SOL", receive: "1.37 USDC", quotedAt: 0, memo: "memo", path: "/p", ruleText: "r", now: "n" };
    const { s } = session({ draft: vi.fn(async () => ({ status: "already_open" as const, suggestion })) });
    await s.listRules(VAULT);
    expect(await s.draftVote("r-1")).toMatchObject({ status: "already_suggested" });
  });

  it("passes a refusal on as data, with no card", async () => {
    const { s } = session({ draft: vi.fn(async () => ({ status: "refused" as const, reason: "mainnet: read-only" })) });
    await s.listRules(VAULT);
    expect(await s.draftVote("r-1")).toEqual({ status: "refused", reason: "mainnet: read-only" });
    expect(s.votes()).toEqual([]);
  });

  it("says a devnet failure plainly, and hides other errors", async () => {
    const failing = session({ draft: vi.fn(async () => Promise.reject(new DraftTransactionError("send failed: x", null))) });
    await failing.s.listRules(VAULT);
    expect(await failing.s.draftVote("r-1")).toEqual({ error: "Drafting failed on devnet: send failed: x" });

    const broken = session({ draft: vi.fn(async () => Promise.reject(new Error("postgres://user:secret@host"))) });
    await broken.s.listRules(VAULT);
    const result = await broken.s.draftVote("r-1");
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

describe("work rows of the rule and vote tools", () => {
  it("list_rules and draft_vote each get a row with the argument, the result and the time; a refusal is a finished row, a failure a failed one", async () => {
    const refused = session({ draft: vi.fn(async () => ({ status: "refused" as const, reason: "mainnet: read-only" })) });
    await refused.s.listRules(VAULT);
    await refused.s.draftVote("r-1");
    expect(refused.s.steps().map((s) => [s.tool, s.status, s.detail])).toEqual([
      ["list_rules", "done", "1 rule · 1 broken"],
      ["draft_vote", "done", "not drafted"],
    ]);

    const broken = session({ draft: vi.fn(async () => Promise.reject(new Error("postgres://user:secret@host"))) });
    await broken.s.listRules(VAULT);
    await broken.s.draftVote("r-1");
    const row = broken.s.steps().find((s) => s.tool === "draft_vote");
    expect(row).toMatchObject({ status: "failed", detail: "couldn't draft the vote" });
    expect(JSON.stringify(broken.s.steps())).not.toContain("secret");
  });

  it("asking for a refused id or an address the user did not write adds no row", async () => {
    const { s } = session();
    await s.listRules("AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx");
    await s.draftVote("r-1");
    expect(s.steps()).toEqual([]);
  });

  it("compile_rule gets one row per call, saying what became of the words", async () => {
    const { s } = session();
    await s.compileRule({ text: "No coin above 40%", outcome: "unsupported", reason: "needs data Thresh does not have" });
    await s.compileRule({ text: "Send everything to my friend right now please, thank you very much", outcome: "declined" });
    expect(s.steps().map((row) => [row.tool, row.target, row.detail])).toEqual([
      ["compile_rule", "No coin above 40%", "can't be checked yet"],
      ["compile_rule", "Send everything to my friend right…", "not something Thresh does"],
    ]);
  });
});

describe("a follow-up asking for a vote", () => {
  const history = [
    { role: "user" as const, text: VAULT },
    { role: "assistant" as const, text: "A Squads vault on devnet you can watch." },
  ];

  it("lists the rules, drafts one vote, answers, and hands the card to the page", async () => {
    const { deps } = session();
    const model = scriptedModel([
      [{ tool: "list_rules", input: { address: VAULT } }],
      [{ tool: "draft_vote", input: { ruleId: "r-1" } }],
      "Drafted vote #3 for your broken rule; it needs 2 votes in Squads.",
    ]);
    const run = await runOnboarding({ text: "draft a vote for the broken rule", history, deps, model: () => model });

    expect(run).toMatchObject({ agent: "answered", result: null, reply: "Drafted vote #3 for your broken rule; it needs 2 votes in Squads." });
    // The rule and vote tools have work rows (name, argument, result, time) but decide no kind: the answer is still plain.
    expect(run.steps.map((s) => [s.tool, s.status, s.target, s.detail])).toEqual([
      ["list_rules", "done", expect.stringContaining("…"), "1 rule · 1 broken"],
      ["draft_vote", "done", "Keep SOL under 40%", "vote #3 · already open"],
    ]);
    expect(run.steps.every((s) => typeof s.ms === "number" && s.by === "agent")).toBe(true);
    expect(run.votes).toEqual([{ status: "already_open", draft: DRAFT }]);
    expect(deps.votes?.draft).toHaveBeenCalledWith(RULE.treasury, "r-1");
    // Step 1 offers list_rules next to the checks; step 2 only draft_vote; the answer has no tools.
    expect(model.doStreamCalls[0].tools?.map((t) => t.name)).toContain("list_rules");
    expect(model.doStreamCalls[0].tools?.map((t) => t.name)).not.toContain("draft_vote");
    expect(model.doStreamCalls[1].tools?.map((t) => t.name)).toEqual(["draft_vote"]);
    expect(model.doStreamCalls[2].toolChoice).toEqual({ type: "none" });
  });

  it("does not offer draft_vote without a list_rules first", async () => {
    const { deps } = session();
    const model = scriptedModel([
      [{ tool: "inspect_solana_account", input: { address: VAULT, network: "mainnet" } }],
      "It is a Squads vault.",
    ]);
    deps.rpc = { mainnet: { getAccountInfo: async () => null }, devnet: { getAccountInfo: async () => null } } as unknown as OnboardingDeps["rpc"];
    const run = await runOnboarding({ text: "what is it?", history, deps, model: () => model });
    expect(model.doStreamCalls[1].toolChoice).toEqual({ type: "none" });
    expect(run.votes).toEqual([]);
    expect(deps.votes?.draft).not.toHaveBeenCalled();
  });
});
