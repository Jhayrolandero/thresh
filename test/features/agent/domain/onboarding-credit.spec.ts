import { describe, expect, it } from "vitest";

import { coinGeckoUses, QUESTION_TOOLS, usedCoinGecko, type OnboardStep } from "@/features/agent/domain/onboarding";
import { describeFailure } from "@/features/agent/domain/step-text";

const step = (over: Partial<OnboardStep>): OnboardStep => ({ id: "x", tool: "coin_market", label: "l", status: "done", by: "agent", dataSource: "coingecko", ...over });

describe("CoinGecko credit", () => {
  it("is owed once any CoinGecko reading finished, whichever tool made it", () => {
    for (const tool of ["get_holdings", "coin_market", "coin_news", "market_overview", "treasury_transfers", "rule_status"] as const) {
      expect(usedCoinGecko([step({ tool })])).toBe(true);
    }
  });

  it("is not owed for a failed or running reading, or one without CoinGecko data", () => {
    expect(usedCoinGecko([step({ status: "failed" }), step({ status: "running" }), step({ dataSource: undefined })])).toBe(false);
    expect(usedCoinGecko([])).toBe(false);
  });

  it("names what the data was, without repeats", () => {
    expect(coinGeckoUses([step({ tool: "get_holdings" })])).toBe("wallet balances");
    expect(coinGeckoUses([step({ id: "a" }), step({ id: "b" }), step({ tool: "coin_news" }), step({ tool: "coin_news", status: "failed" })])).toBe("prices, news");
  });

  it("treats market and rule reads as plain answers, and checks of an address as not", () => {
    expect([...QUESTION_TOOLS].sort()).toEqual([
      "alert_history",
      "coin_market",
      "coin_news",
      "holding_liquidity",
      "holdings_breakdown",
      "market_overview",
      "rule_status",
      "suggest_rules",
      "vote_status",
    ]);
  });

  it("blames CoinGecko for a failed CoinGecko tool and Solana for a failed account read", () => {
    expect(describeFailure("coin_market", "failed")).toBe("CoinGecko didn't answer");
    expect(describeFailure("treasury_transfers", "failed")).toBe("CoinGecko didn't answer");
    expect(describeFailure("rule_status", "failed")).toBe("couldn't read the rules");
    expect(describeFailure("inspect_solana_account", "failed")).toBe("Solana didn't answer");
  });
});
