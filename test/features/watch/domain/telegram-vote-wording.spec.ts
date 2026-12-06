import { describe, expect, it } from "vitest";

import type { RuleFacts } from "@/features/watch/domain/alert";
import { shareBrokenLine, telegramText } from "@/features/watch/domain/telegram-message";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";

const facts = (over: Partial<RuleFacts> = {}): RuleFacts => ({ kind: "rule_broken", ruleId: "r1", ruleText: "Keep SOL at or below 65%", now: "SOL 84.6%", detail: "d", limit: 65, vote: null, ...over });
const alert = (f: RuleFacts) => ({ title: "Rule broken: Keep SOL at or below 65%", body: "The model's explanation.", source: "Rule check · CoinGecko data", facts: f });
const links = { voteUrl: "https://app.example/t/v/votes/s1", alertsUrl: "https://app.example/t/v/alerts", voteWarning: "mainnet · approving trades real funds inside the vault" };
const suggested = { status: "suggested" as const, swap: "sell 0.0147 SOL for ~0.88 USDC inside the vault (Jupiter quote x)", sell: "0.0147 SOL", receive: "0.88 USDC" };

describe("the Telegram alert for a broken share rule (vote flow design, Flow 1)", () => {
  it("Rule broken: <asset> is <now>% of the treasury. Your limit is <limit>%.", () => {
    expect(shareBrokenLine(facts())).toBe("Rule broken: SOL is 84.6% of the treasury. Your limit is 65%.");
  });

  it("a suggestion: the three lines, then the mainnet warning, the alerts link and the CoinGecko credit; the model's body and the link text are gone", () => {
    const text = telegramText(alert(facts({ vote: suggested })), { ...links, createButton: true });
    expect(text.split("\n").slice(0, 6)).toEqual([
      "Rule broken: SOL is 84.6% of the treasury. Your limit is 65%.",
      "",
      "Thresh suggests: sell 0.0147 SOL for about 0.88 USDC.",
      "",
      "Nothing has been traded yet.",
      "",
    ]);
    expect(text).toContain(links.voteWarning);
    expect(text).toContain(COINGECKO_ATTRIBUTION);
    expect(text).not.toContain("The model's explanation.");
    expect(text).not.toContain("votes/s1");
    expect(text).not.toMatch(/drafted/i);
  });

  it("with no Create proposal button to carry it, the suggestion's link goes in the text", () => {
    expect(telegramText(alert(facts({ vote: suggested })), { ...links, createButton: false })).toContain("https://app.example/t/v/votes/s1");
  });

  it("any other rule keeps today's title, body and suggestion line", () => {
    const text = telegramText(alert(facts({ limit: undefined, now: "1 in 24h", vote: suggested })), { ...links, createButton: true });
    expect(text).toContain("Rule broken: Keep SOL at or below 65%\n\nThe model's explanation.");
    expect(text).toContain("A member with Propose permission creates it: https://app.example/t/v/votes/s1");
    expect(shareBrokenLine(facts({ limit: undefined }))).toBeNull();
    expect(shareBrokenLine(facts({ now: "$2,500" }))).toBeNull();
  });

  it("an alert made before the sentence existed (no sell and receive) keeps the old suggestion line under the new first line", () => {
    const text = telegramText(alert(facts({ vote: { status: "suggested", swap: "sell 0.01 SOL for ~1 USDC inside the vault (Jupiter quote x)" } })), links);
    expect(text).toContain("Rule broken: SOL is 84.6% of the treasury. Your limit is 65%.");
    expect(text).toContain("Thresh suggests: sell 0.01 SOL for ~1 USDC inside the vault");
  });
});
