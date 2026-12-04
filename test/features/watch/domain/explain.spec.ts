import { describe, expect, it } from "vitest";

import type { PaymentFacts, PriceFacts, RuleFacts } from "@/features/watch/domain/alert";
import { acceptableExplanation, templateExplanation, ungroundedInText } from "@/features/watch/domain/explain";

const payment: PaymentFacts = {
  kind: "payment_out",
  transferId: "t",
  txHash: "h",
  at: "2026-12-04T10:00:00Z",
  token: "USDC",
  amount: "4,000",
  amountUsd: "$4,000",
  toAddress: "7Gk2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9vQp",
  toAddressShort: "7Gk2…9vQp",
  firstToAddress: true,
  windowDays: 30,
};
const price: PriceFacts = {
  kind: "price_move",
  symbol: "SOL",
  direction: "down",
  changePct: "12.3%",
  windowHours: 24,
  sharePct: "55%",
  valueUsd: "$12,400",
  headlines: [{ title: "Solana upgrade ships 3 weeks early", sourceName: "CoinDesk" }],
};
const rule: RuleFacts = { kind: "rule_broken", ruleId: "r", ruleText: "No coin above 40%", now: "SOL −2.3%", detail: "SOL's share is 55%, past the 40% limit.", vote: { status: "drafted" } };

describe("number grounding", () => {
  it("accepts numbers written the way the facts write them: commas, dollar signs, percent signs, 24h, 30 days", () => {
    expect(ungroundedInText("4,000 USDC ($4,000) went out; first payment there in 30 days.", payment)).toEqual([]);
    expect(ungroundedInText("SOL fell 12.3% in 24h and is now 55% of the treasury worth $12,400.", price)).toEqual([]);
  });

  it("rejects a number the facts lack, a rounded one, and a computed one", () => {
    expect(ungroundedInText("About 4,100 USDC went out.", payment)).toEqual([4100]);
    expect(ungroundedInText("SOL fell 12% in 24h.", price)).toEqual([12]);
    expect(ungroundedInText("That is 45% of the stablecoins.", payment)).toEqual([45]);
  });

  it("ignores minus signs (the facts keep direction in words) and digits glued to letters, like a shortened address", () => {
    expect(ungroundedInText("It dropped −2.3% so far.", rule)).toEqual([]);
    expect(ungroundedInText("Sent to 7Gk2…9vQp.", payment)).toEqual([]);
    expect(ungroundedInText("Sent to 9xQeW…2abc.", payment)).toEqual([]);
  });

  it("does not let the digits of a timestamp or an id make a number grounded", () => {
    // payment.at is 2026-12-04T10:00:00Z: 12, 4, 10 and 2026 are in it, but the note never says them.
    expect(ungroundedInText("That is 12% of the treasury.", payment)).toEqual([12]);
    expect(ungroundedInText("It happened at 10.", payment)).toEqual([10]);
    const withIds: PaymentFacts = { ...payment, transferId: "solana_475823048_253nV1_77_1_out", txHash: "5Kq9", toAddress: "AAAA88BBBB" };
    expect(ungroundedInText("77 USDC went out.", withIds)).toEqual([77]);
    expect(ungroundedInText("Block 475823048 saw it.", withIds)).toEqual([475823048]);
    const ruleWithId: RuleFacts = { ...rule, ruleId: "938991d5-428-9999-aaaa" };
    expect(ungroundedInText("It is 428 now.", ruleWithId)).toEqual([428]);
    expect(ungroundedInText("It is 9999 now.", ruleWithId)).toEqual([9999]);
  });

  it("takes numbers from the headlines in the facts", () => {
    expect(ungroundedInText("News says the upgrade shipped 3 weeks early.", price)).toEqual([]);
    expect(ungroundedInText("News says the upgrade shipped 4 weeks early.", price)).toEqual([4]);
  });

  it("accepts short plain text only", () => {
    expect(acceptableExplanation("4,000 USDC went to a new address.", payment)).toBe(true);
    expect(acceptableExplanation("ok", payment)).toBe(false);
    expect(acceptableExplanation("x".repeat(500), payment)).toBe(false);
    expect(acceptableExplanation("Two\nlines of text here.", payment)).toBe(false);
    expect(acceptableExplanation("See https://example.com for the 4,000 USDC.", payment)).toBe(false);
  });
});

describe("templateExplanation", () => {
  it("says a payment from the facts alone, and what it can't say", () => {
    expect(templateExplanation(payment)).toBe("4,000 USDC (about $4,000 at today's price) went to 7Gk2…9vQp. It is the first payment to this address in 30 days.");
    expect(templateExplanation({ ...payment, firstToAddress: false })).toContain("paid before");
    expect(templateExplanation({ ...payment, firstToAddress: null })).not.toMatch(/first payment|paid before/);
    expect(templateExplanation({ ...payment, amountUsd: null })).toContain("No price is known");
  });

  it("says a price move with the top headline, and none when there is no news", () => {
    expect(templateExplanation(price)).toBe("SOL is down 12.3% in 24h, and it is 55% of the treasury ($12,400). Latest news: “Solana upgrade ships 3 weeks early”.");
    expect(templateExplanation({ ...price, headlines: [] })).toBe("SOL is down 12.3% in 24h, and it is 55% of the treasury ($12,400).");
  });

  it("says a rule alert with the rule check's own sentence", () => {
    expect(templateExplanation(rule)).toBe("SOL's share is 55%, past the 40% limit.");
  });

  it("only uses numbers that are in its own facts", () => {
    for (const facts of [payment, price, rule]) expect(ungroundedInText(templateExplanation(facts), facts)).toEqual([]);
  });
});
