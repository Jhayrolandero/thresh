import { describe, expect, it } from "vitest";

import { afterFailedPost, isNewAlert, isPostedToTelegram } from "@/features/watch/domain/alert";
import { agoText } from "@/features/watch/domain/ago";
import { toAlertView } from "@/features/watch/domain/alert-view";
import { usd } from "@/features/watch/domain/format-facts";
import { alertsTabUrl, telegramText } from "@/features/watch/domain/telegram-message";

describe("telegram status", () => {
  it("counts failed tries in the status, three at most", () => {
    expect(afterFailedPost("pending")).toBe("failed_1");
    expect(afterFailedPost("failed_1")).toBe("failed_2");
    expect(afterFailedPost("failed_2")).toBe("failed_3");
  });

  it("does not post a rule coming back to OK", () => {
    expect(isPostedToTelegram("rule_recovered")).toBe(false);
    expect(isPostedToTelegram("rule_broken")).toBe(true);
  });
});

describe("New and ago", () => {
  it("is new for 24 hours", () => {
    expect(isNewAlert(1000, 1000 + 24 * 3600_000 - 1)).toBe(true);
    expect(isNewAlert(1000, 1000 + 24 * 3600_000)).toBe(false);
  });

  it("reads times as people do", () => {
    expect(agoText(0, 59_000)).toBe("just now");
    expect(agoText(0, 120_000)).toBe("2 min ago");
    expect(agoText(0, 3600_000)).toBe("1 h ago");
    expect(agoText(0, 3 * 86400_000)).toBe("3 d ago");
    expect(agoText(5000, 0)).toBe("just now");
  });
});

describe("telegramText", () => {
  const alert = { title: "Rule broken: No coin above 40%", body: "SOL is 100% of the treasury.", source: "Rule check · CoinGecko data" };
  const links = { voteUrl: "https://explorer.solana.com/tx/abc?cluster=devnet", alertsUrl: "http://localhost:3100/t/V/alerts?network=devnet" };

  it("links the vote, the app, the source and the CoinGecko credit", () => {
    const text = telegramText({ ...alert, facts: { kind: "rule_broken", ruleId: "r", ruleText: "x", now: "", detail: "", vote: { status: "drafted" } } }, links);
    expect(text).toBe(
      [alert.title, "", alert.body, "", `Review the draft vote: ${links.voteUrl}`, "", `All alerts: ${links.alertsUrl}`, "", alert.source, "Data by CoinGecko API"].join("\n"),
    );
  });

  it("says a mainnet vote trades real funds", () => {
    const text = telegramText({ ...alert, facts: { kind: "rule_broken", ruleId: "r", ruleText: "x", now: "", detail: "", vote: { status: "drafted" } } }, { ...links, voteWarning: "mainnet · approving trades real funds inside the vault" });
    expect(text).toContain(`Review the draft vote (mainnet · approving trades real funds inside the vault): ${links.voteUrl}`);
  });

  it("says why there is no vote", () => {
    const text = telegramText({ ...alert, facts: { kind: "rule_broken", ruleId: "r", ruleText: "x", now: "", detail: "", vote: { status: "none", reason: "mainnet is read-only" } } }, { ...links, voteUrl: null });
    expect(text).toContain("No vote was drafted: mainnet is read-only");
    expect(text).not.toContain("Review the draft vote");
  });

  it("a suggestion (Level 1): Thresh suggests the swap, a member with Propose creates it at the link, then the mainnet warning; never 'Review the draft vote'", () => {
    const vote = { status: "suggested" as const, swap: "sell 0.01 SOL for ~1.37 USDC inside the vault (Jupiter quote 2026-12-06 10:00 UTC)" };
    const text = telegramText(
      { ...alert, facts: { kind: "rule_broken", ruleId: "r", ruleText: "x", now: "", detail: "", vote } },
      { ...links, voteUrl: "https://app.example/t/V/votes/s1", voteWarning: "mainnet · approving trades real funds inside the vault" },
    );
    expect(text).toContain(
      "Thresh suggests: sell 0.01 SOL for ~1.37 USDC inside the vault (Jupiter quote 2026-12-06 10:00 UTC). A member with Propose permission creates it: https://app.example/t/V/votes/s1\nmainnet · approving trades real funds inside the vault",
    );
    expect(text).not.toContain("Review the draft vote");
    expect(text).not.toMatch(/drafted/i);
  });

  it("builds the Alerts tab link, with the network only off mainnet", () => {
    expect(alertsTabUrl("https://app.example/", "V", "mainnet")).toBe("https://app.example/t/V/alerts");
    expect(alertsTabUrl("http://localhost:3100", "V", "devnet")).toBe("http://localhost:3100/t/V/alerts?network=devnet");
  });
});

describe("toAlertView", () => {
  const base = { id: "a", kind: "rule_broken" as const, title: "t", body: "b", source: "s", createdAt: new Date(5000) };

  it("links a draft vote on devnet Explorer and carries the reason when there is none", () => {
    const withVote = toAlertView({ ...base, facts: { kind: "rule_broken", vote: { status: "drafted" } }, draft: { signature: "sig", proposalPda: "pda" } }, "devnet");
    expect(withVote).toMatchObject({ createdAt: 5000, voteUrl: "https://explorer.solana.com/tx/sig?cluster=devnet", voteNote: null, voteWarning: null });
    const without = toAlertView({ ...base, facts: { kind: "rule_broken", vote: { status: "none", reason: "mainnet" } }, draft: null }, "devnet");
    expect(without).toMatchObject({ voteUrl: null, voteNote: "mainnet" });
    expect(toAlertView({ ...base, kind: "payment_out", facts: { kind: "payment_out" }, draft: null }, "devnet").voteNote).toBeNull();
    const suggested = toAlertView({ ...base, facts: { kind: "rule_broken", vote: { status: "suggested", swap: "sell 1 SOL" } }, draft: null }, "mainnet");
    expect(suggested).toMatchObject({ voteUrl: null, voteNote: "Thresh suggests: sell 1 SOL. A member with Propose permission creates it from the treasury's Rules tab." });
  });

  it("links a mainnet vote on mainnet Explorer, with the real-funds warning", () => {
    const withVote = toAlertView({ ...base, facts: { kind: "rule_broken", vote: { status: "drafted" } }, draft: { signature: "sig", proposalPda: "pda" } }, "mainnet");
    expect(withVote).toMatchObject({ voteUrl: "https://explorer.solana.com/tx/sig", voteWarning: "mainnet · approving trades real funds inside the vault" });
    expect(toAlertView({ ...base, facts: { kind: "rule_broken", vote: { status: "none", reason: "x" } }, draft: null }, "mainnet").voteWarning).toBeNull();
  });
});

describe("usd in alert text", () => {
  it("reads a tiny positive amount as under $0.01, never in scientific notation", () => {
    expect(usd(7.9e-10)).toBe("under $0.01");
    expect(usd(0.0042)).toBe("under $0.01");
    expect(usd(7.9e-10)).not.toMatch(/e-/);
  });

  it("keeps whole dollars, cents and two significant digits down to a cent", () => {
    expect(usd(3_338_265.4)).toBe("$3,338,265");
    expect(usd(12.4)).toBe("$12.40");
    expect(usd(0.42)).toBe("$0.42");
    expect(usd(0.0153)).toBe("$0.015");
    expect(usd(0)).toBe("$0");
  });
});
