import { describe, expect, it } from "vitest";

import { KIND_LINES, summarizeResult } from "@/features/agent/domain/onboarding-copy";
import { describeActivity } from "@/features/agent/domain/step-text";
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
