import { describe, expect, it } from "vitest";

import { decodeSquadsMultisigState } from "@/features/treasury/data/solana/squads";
import { CANNOT_PROPOSE_LINE, checkProposer } from "@/features/vote-drafts/domain/proposer-permission";

import { solanaFixture } from "../../treasury/data/solana/fake-rpc";

const PROPOSER = "4Bdm9XBxe9RJqEUdskBuhvEuH9nmHd4oZedh3oKYwucg";
const FULL_MEMBER = "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q";

/** The demo multisig as recorded on devnet (2026-12-04): Thresh with Initiate only, three full members. */
function demoMembers() {
  const recorded = solanaFixture("devnet-account-multisig") as { response: { result: { value: { data: [string, string] } } } };
  const state = decodeSquadsMultisigState(Uint8Array.from(Buffer.from(recorded.response.result.value.data[0], "base64")));
  if (!state) throw new Error("fixture did not decode");
  return state.members;
}

describe("checkProposer", () => {
  it("accepts a member with Initiate only (the demo multisig's Thresh)", () => {
    expect(checkProposer(demoMembers(), PROPOSER)).toEqual({ ok: true });
  });

  it("refuses a key that can also vote and execute", () => {
    const result = checkProposer(demoMembers(), FULL_MEMBER);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/vote or execute/);
  });

  it("refuses Initiate + Vote, and Initiate + Execute", () => {
    expect(checkProposer([{ key: PROPOSER, permissions: 1 | 2 }], PROPOSER).ok).toBe(false);
    expect(checkProposer([{ key: PROPOSER, permissions: 1 | 4 }], PROPOSER).ok).toBe(false);
  });

  it("refuses a member without Initiate", () => {
    const result = checkProposer([{ key: PROPOSER, permissions: 0 }], PROPOSER);
    expect(!result.ok && result.reason).toContain(CANNOT_PROPOSE_LINE);
  });

  it("refuses a key that is not a member", () => {
    const result = checkProposer(demoMembers(), "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx");
    expect(!result.ok && result.reason).toBe(`${CANNOT_PROPOSE_LINE}: Thresh is not a member of this Squads.`);
  });

  it("gives each refusal a code: only not-a-member and no-Propose become a suggestion (Level 1), never a key that can vote", () => {
    expect(checkProposer([], PROPOSER)).toMatchObject({ ok: false, code: "not_member" });
    expect(checkProposer([{ key: PROPOSER, permissions: 2 }], PROPOSER)).toMatchObject({ ok: false, code: "no_propose" });
    expect(checkProposer([{ key: PROPOSER, permissions: 1 | 2 }], PROPOSER)).toMatchObject({ ok: false, code: "can_vote" });
  });
});
