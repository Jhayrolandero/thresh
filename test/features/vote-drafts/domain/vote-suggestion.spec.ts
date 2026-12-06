import { describe, expect, it } from "vitest";

import {
  CREATE_HEADROOM_BYTES,
  CREATE_LOGGED_OUT_LINE,
  CREATE_NOT_MEMBER_LINE,
  CREATE_NO_PROPOSE_LINE,
  STALE_INDEX_LINE,
  checkPrepared,
  createRight,
  creationCostLine,
  pickFeePayer,
  suggestionLine,
  suggestionMessage,
  suggestsInstead,
  toVoteSuggestion,
  type PreparedCreate,
} from "@/features/vote-drafts/domain/vote-suggestion";
import { MAINNET_VOTE_WARNING } from "@/features/vote-drafts/domain/vote-draft";

const suggestion = { sell: "0.01 SOL", receive: "1.37 USDC", quotedAt: Date.parse("2026-12-06T10:00:00Z"), network: "mainnet" as const };

describe("suggestsInstead (Level 1)", () => {
  it("turns the four refusals into a suggestion on mainnet only; a key that can vote or execute stays refused", () => {
    for (const code of ["not_member", "no_propose", "no_key", "low_balance"] as const) {
      expect(suggestsInstead(code, "mainnet"), code).toBe(true);
      expect(suggestsInstead(code, "devnet"), code).toBe(false);
    }
    expect(suggestsInstead("can_vote", "mainnet")).toBe(false);
    expect(suggestsInstead("other", "mainnet")).toBe(false);
  });
});

describe("createRight", () => {
  const members = [
    { key: "propose", permissions: 1 },
    { key: "all", permissions: 7 },
    { key: "vote-execute", permissions: 6 },
  ];
  it("allows a member with Propose (Initiate), whatever else it may do", () => {
    expect(createRight("propose", members)).toEqual({ allowed: true });
    expect(createRight("all", members)).toEqual({ allowed: true });
  });
  it("refuses everyone else with the reason in words", () => {
    expect(createRight("vote-execute", members)).toEqual({ allowed: false, reason: CREATE_NO_PROPOSE_LINE });
    expect(createRight("stranger", members)).toEqual({ allowed: false, reason: CREATE_NOT_MEMBER_LINE });
    expect(createRight(null, members)).toEqual({ allowed: false, reason: `${CREATE_LOGGED_OUT_LINE}.` });
  });
});

describe("checkPrepared", () => {
  const prepared: PreparedCreate = { member: "m", transactionIndex: 5, transaction: "tx", expiresAt: 1_000 };
  it("accepts the member's own, unexpired build at the next index", () => {
    expect(checkPrepared(prepared, { wallet: "m", now: 1_000, nextIndex: 5 })).toEqual({ ok: true, prepared });
  });
  it("never a transaction built for a stale index", () => {
    expect(checkPrepared(prepared, { wallet: "m", now: 0, nextIndex: 6 })).toEqual({ ok: false, reason: STALE_INDEX_LINE, rebuild: true });
  });
  it("refuses another wallet's, an expired one, and none", () => {
    expect(checkPrepared(prepared, { wallet: "x", now: 0, nextIndex: 5 })).toMatchObject({ ok: false, rebuild: true, reason: expect.stringContaining("another wallet") });
    expect(checkPrepared(prepared, { wallet: "m", now: 1_001, nextIndex: 5 })).toMatchObject({ ok: false, reason: "The review expired. Review again." });
    expect(checkPrepared(null, { wallet: "m", now: 0, nextIndex: 5 })).toMatchObject({ ok: false, rebuild: true });
  });
});

describe("words", () => {
  it("Telegram: Thresh suggests, the swap, who creates it and the link, then the mainnet warning; never 'drafted'", () => {
    const text = suggestionMessage(suggestion, null);
    expect(text).toBe(`Thresh suggests: sell 0.01 SOL for about 1.37 USDC.\nNothing has been traded yet.\n${MAINNET_VOTE_WARNING}`);
    // Where no Create proposal button can open the page, its link goes under the text.
    expect(suggestionMessage(suggestion, "https://app.example/t/v/votes/s1")).toBe(`${text}\nhttps://app.example/t/v/votes/s1`);
    expect(text).not.toMatch(/drafted/i);
    expect(suggestionLine("x", null)).toBe("Thresh suggests: x. A member with Propose permission creates it from the treasury's Rules tab.");
  });
  it("the cost line, from the measured lamports", () => {
    expect(creationCostLine(7_325_280)).toBe("Creating this costs about 0.00732528 SOL from your wallet (a deposit Squads holds for the proposal, plus the network fee).");
  });
  it("keeps 128 bytes free: the 2 mainnet Lighthouse instructions (103 bytes) plus a compute unit price (12), rounded up", () => {
    expect(CREATE_HEADROOM_BYTES).toBe(128);
    expect(CREATE_HEADROOM_BYTES).toBeGreaterThanOrEqual(103 + 12);
  });
  it("a stored suggestion as the app shows it: every digit of the amounts, its page by id", () => {
    const view = toVoteSuggestion(
      {
        id: "s1",
        ruleId: "r1",
        multisig: "ms",
        suggestion: {
          ruleText: "r",
          now: "n",
          sell: { mint: "So", symbol: "SOL", decimals: 9, amountRaw: "2294766" },
          buy: { mint: "EP", symbol: "USDC", decimals: 6, amountRaw: "137424" },
          memo: "memo",
          quotedAt: 5,
        },
      },
      { address: "vault", network: "mainnet" },
    );
    expect(view).toEqual({ suggestionId: "s1", ruleId: "r1", network: "mainnet", multisig: "ms", vault: "vault", sell: "0.002294766 SOL", receive: "0.137424 USDC", quotedAt: 5, memo: "memo", path: "/t/vault/votes/s1", ruleText: "r", now: "n" });
  });
});

describe("pickFeePayer", () => {
  it("the member with the most SOL, when it can pay a fee; else none", () => {
    expect(pickFeePayer([{ key: "a", lamports: 5_000_000 }, { key: "b", lamports: 9_000_000 }])).toBe("b");
    expect(pickFeePayer([{ key: "a", lamports: 10 }])).toBeNull();
    expect(pickFeePayer([])).toBeNull();
  });
});
