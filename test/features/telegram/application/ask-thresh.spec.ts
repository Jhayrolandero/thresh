import { describe, expect, it, vi } from "vitest";

import type { OnboardingRun, RunOnboardingInput } from "@/features/agent/application/onboarding-agent";
import type { OnboardStep } from "@/features/agent/domain/onboarding";
import { CHAT_EMPTY_LINE } from "@/features/agent/domain/onboarding-copy";
import { createAskThresh } from "@/features/telegram/application/ask-thresh";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";

import { WALLET, stableRuleAction } from "./fakes";

const QUESTION = { text: "what do we hold?", treasury: { address: WALLET, network: "mainnet" as const } };
const holdingsStep = (over: Partial<OnboardStep>): OnboardStep => ({
  id: "holdings:mainnet:x",
  tool: "get_holdings",
  label: "Reading balances",
  status: "done",
  by: "agent",
  dataSource: "coingecko",
  ...over,
});

function asker(run: Partial<OnboardingRun>) {
  const runFn = vi.fn<(input: RunOnboardingInput) => Promise<OnboardingRun>>(async () => ({ result: null, agent: "answered", steps: [], ruleProposals: [], ...run }));
  const runInput = { deps: {} as RunOnboardingInput["deps"], model: () => ({}) as ReturnType<RunOnboardingInput["model"]> };
  return { runFn, ask: createAskThresh({ run: runFn, runInput }) };
}

describe("createAskThresh", () => {
  it("runs Thresh scoped to the treasury and sends the answer", async () => {
    const { runFn, ask } = asker({ reply: "A multisig needs several approvals." });
    expect(await ask(QUESTION)).toEqual({ text: "A multisig needs several approvals.", actions: [], notes: [], changeRequested: false });
    expect(runFn.mock.calls[0][0]).toMatchObject({ text: "what do we hold?", treasury: QUESTION.treasury, history: [], propose: true });
  });

  it("adds the CoinGecko credit when a CoinGecko reading was part of the run", async () => {
    const { ask } = asker({
      result: { kind: "wallet", summary: "It holds 3 coins worth $1,234." },
      steps: [holdingsStep({})],
    });
    expect((await ask(QUESTION)).text).toBe(`It holds 3 coins worth $1,234.\n\n${COINGECKO_ATTRIBUTION}`);
  });

  it("no credit when the CoinGecko read failed or never ran", async () => {
    expect((await asker({ result: { kind: "wallet", summary: "No luck." }, steps: [holdingsStep({ status: "failed" })] }).ask(QUESTION)).text).toBe("No luck.");
    expect((await asker({ reply: "Hi!" }).ask(QUESTION)).text).toBe("Hi!");
  });

  it("falls back to the undecided line, then to the empty line", async () => {
    expect((await asker({ undecidedLine: "Couldn't finish the checks." }).ask(QUESTION)).text).toBe("Couldn't finish the checks.");
    expect((await asker({}).ask(QUESTION)).text).toBe(CHAT_EMPTY_LINE);
  });

  it("hands over the bot message the member replied to, as an earlier assistant turn", async () => {
    const { runFn, ask } = asker({ reply: "ok" });
    await ask({ ...QUESTION, repliedTo: "It holds 3 coins." });
    expect(runFn.mock.calls[0][0].history).toEqual([{ role: "assistant", text: "It holds 3 coins." }]);
  });

  describe("proposed changes", () => {
    const rule = stableRuleAction();
    const rename = { kind: "rename" as const, label: "Ops Squad" };

    it("passes the agent's proposals on, with the model's words kept apart", async () => {
      const { ask } = asker({ reply: "Here's the rule.", actions: [rule, rename] });
      expect(await ask(QUESTION)).toEqual({ text: "Here's the rule.", actions: [rule, rename], notes: [], changeRequested: true });
    });

    it("explains rules it could not use, in the checker's words, next to the ones it could", async () => {
      const { ask } = asker({
        reply: "ok",
        actions: [rule],
        ruleProposals: [{ status: "unsupported", text: "tell us when whales sell", reason: "Whale data isn't available." }],
      });
      expect((await ask(QUESTION)).notes).toEqual(['Not added: "tell us when whales sell". Whale data isn\'t available.']);
    });

    it("drops a rule that names a coin the treasury does not hold, and says why instead of the model's words", async () => {
      const bonk = { ...rule, text: "keep BONK under 10%", check: { version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_share", coin: "BONK", op: "<=", threshold: 10 }] } as never };
      const runFn = vi.fn(async () => ({ result: null, agent: "answered" as const, steps: [], ruleProposals: [], reply: "Here's the rule.", actions: [bonk] }));
      const ask = createAskThresh({ run: runFn, runInput: { deps: {} as never, model: (() => ({})) as never }, heldCoins: async () => new Set(["SOL", "USDC"]) });
      expect(await ask(QUESTION)).toEqual({ text: "Not added: \"keep BONK under 10%\". This treasury doesn't hold BONK, so there is nothing to check.", actions: [], notes: [], changeRequested: true });
    });

    it("keeps a rule when the holdings can't be read, as the web does", async () => {
      const runFn = vi.fn(async () => ({ result: null, agent: "answered" as const, steps: [], ruleProposals: [], reply: "ok", actions: [rule] }));
      const ask = createAskThresh({ run: runFn, runInput: { deps: {} as never, model: (() => ({})) as never }, heldCoins: async () => Promise.reject(new Error("CoinGecko down")) });
      expect((await ask(QUESTION)).actions).toEqual([rule]);
    });
  });
});
