import { describe, expect, it } from "vitest";

import { ACTIVITY_ACTIONS, ACTIVITY_FILTERS, activityLine, actorText, parseActivityFilter } from "@/features/ops/domain/activity";

const TREASURY = { label: "Pyth ops", address: "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2" };
const UNNAMED = { label: null, address: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc" };

describe("activity", () => {
  it("All has every action; a named filter never shares one; watching, renaming and AI model changes show under All only (the board has no filter for them)", () => {
    const named = ACTIVITY_FILTERS.filter((f) => f.id !== "all").flatMap((f) => [...f.actions]);
    expect(new Set(named).size).toBe(named.length);
    expect([...ACTIVITY_FILTERS[0].actions]).toEqual([...ACTIVITY_ACTIONS]);
    expect(ACTIVITY_ACTIONS.filter((a) => !named.includes(a as never))).toEqual(["watch", "rename", "ai_model_set", "ai_model_reset"]);
  });
  it("reads an unknown filter as All", () => {
    expect(parseActivityFilter("rules")).toBe("rules");
    expect(parseActivityFilter("nope")).toBe("all");
    expect(parseActivityFilter(undefined)).toBe("all");
  });
  it("writes each action as a sentence", () => {
    const line = (action: (typeof ACTIVITY_ACTIONS)[number], detail: string | null = null, treasury: { label: string | null; address: string } | null = TREASURY) => activityLine({ action, detail, treasury });
    expect(line("login", null, null)).toBe("logged in");
    expect(line("watch", null, UNNAMED)).toBe("watched Treasury 3dnr…LTzc");
    expect(line("rule_add", "Keep at least 30% in stablecoins")).toBe("added a rule: Keep at least 30% in stablecoins");
    expect(line("rule_pause")).toBe("paused a rule");
    expect(line("rule_resume", "Max 40% in one coin")).toBe("resumed a rule: Max 40% in one coin");
    expect(line("rule_delete")).toBe("deleted a rule");
    expect(line("rename", "Pyth ops")).toBe("renamed Treasury GAdn…bJA2 to Pyth ops");
    expect(line("vote_draft")).toBe("drafted a vote on Pyth ops");
    expect(line("telegram_link", null, null)).toBe("linked a Telegram group");
    expect(line("telegram_unlink", null, null)).toBe("unlinked a Telegram group");
    expect(line("ai_model_set", "agent → proxy:gpt-6", null)).toBe("switched an AI model: agent → proxy:gpt-6");
    expect(line("ai_model_reset", "fast", null)).toBe("reset an AI model to .env: fast");
  });
  it("names who did it: the wallet short, else the Telegram user, else a dash", () => {
    expect(actorText({ wallet: TREASURY.address, telegramUserId: 5 })).toBe("GAdn…bJA2");
    expect(actorText({ wallet: null, telegramUserId: 501 })).toBe("Telegram 501");
    expect(actorText({ wallet: null, telegramUserId: null })).toBe("—");
  });
});
