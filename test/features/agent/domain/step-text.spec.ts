import { describe, expect, it } from "vitest";

import { KIND_LINES, summarizeResult } from "@/features/agent/domain/onboarding-copy";
import { describeActivity, describeCompile, describeFailure, describeRuleTarget, describeRules, describeVote, STEP_LABELS } from "@/features/agent/domain/step-text";
import type { SquadsActivity } from "@/features/treasury/domain/solana-account";

const activity = (over: Partial<SquadsActivity>): SquadsActivity => ({
  address: "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2",
  network: "mainnet",
  verdict: "none",
  signaturesChecked: 6,
  transactionsRead: 6,
  squadsTransactions: 0,
  ...over,
});

describe("describeActivity", () => {
  it("claims 'no Squads transactions' only when every one was read", () => {
    expect(describeActivity(activity({}))).toBe("no Squads transactions in the last 6");
  });

  it("a partial read says how far it got", () => {
    expect(describeActivity(activity({ verdict: "unknown", transactionsRead: 4 }))).toBe("checked 4 of 6, couldn't read the rest");
  });

  it("nothing read at all", () => {
    expect(describeActivity(activity({ verdict: "unknown", transactionsRead: 0 }))).toBe("couldn't read its transactions");
  });

  it("an address with no transactions", () => {
    expect(describeActivity(activity({ signaturesChecked: 0, transactionsRead: 0 }))).toBe("no transactions yet");
  });
});

describe("summarizeResult", () => {
  it("uses the kind's line, and says devnet when it is on devnet", () => {
    expect(summarizeResult({ kind: "wallet", network: "mainnet" })).toBe(KIND_LINES.wallet);
    expect(summarizeResult({ kind: "squads_multisig", network: "devnet" })).toBe(`${KIND_LINES.squads_multisig} It lives on devnet.`);
  });

  it("never says an empty address lives on devnet", () => {
    expect(summarizeResult({ kind: "empty_account", network: "devnet" })).toBe(KIND_LINES.empty_account);
  });
});

describe("the rule and vote rows", () => {
  it("every tool has a label, and a failed row says what could not be done", () => {
    for (const tool of ["compile_rule", "list_rules", "draft_vote"] as const) expect(STEP_LABELS[tool].length).toBeGreaterThan(0);
    expect(describeFailure("compile_rule", "failed")).toBe("couldn't read the rule");
    expect(describeFailure("list_rules", "failed")).toBe("couldn't read the rules");
    expect(describeFailure("draft_vote", "failed")).toBe("couldn't draft the vote");
    expect(describeFailure("draft_vote", "timed_out")).toBe("ran out of time");
  });

  it("shortens a rule to one line", () => {
    expect(describeRuleTarget("  No coin\n above 40%  ")).toBe("No coin above 40%");
    expect(describeRuleTarget("x".repeat(50))).toHaveLength(36);
  });

  it("says what became of a rule, how many rules there are and what a vote came to", () => {
    expect(describeCompile("compiled")).toBe("ready to add");
    expect(describeCompile("unsupported")).toBe("can't be checked yet");
    expect(describeRules([])).toBe("no rules");
    expect(describeRules([{ status: "broken" }, { status: "ok" }, { status: "broken" }])).toBe("3 rules · 2 broken");
    expect(describeRules([{ status: "ok" }])).toBe("1 rule · 0 broken");
    expect(describeVote({ status: "refused" })).toBe("not drafted");
    expect(describeVote({ status: "drafted", draft: { transactionIndex: 7 } })).toBe("vote #7");
    expect(describeVote({ status: "already_open", draft: { transactionIndex: 7 } })).toBe("vote #7 · already open");
    expect(describeVote({ status: "suggested", suggestion: {} })).toBe("suggested · nothing on chain");
    expect(describeVote({ status: "already_open", suggestion: {} })).toBe("suggested · nothing on chain · already suggested");
  });
});
