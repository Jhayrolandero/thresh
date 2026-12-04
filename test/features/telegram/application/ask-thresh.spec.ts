import { describe, expect, it, vi } from "vitest";

import type { OnboardingRun, RunOnboardingInput } from "@/features/agent/application/onboarding-agent";
import type { OnboardStep } from "@/features/agent/domain/onboarding";
import { CHAT_EMPTY_LINE } from "@/features/agent/domain/onboarding-copy";
import { createAskThresh } from "@/features/telegram/application/ask-thresh";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";

import { WALLET } from "./fakes";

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
    expect(await ask(QUESTION)).toBe("A multisig needs several approvals.");
    expect(runFn.mock.calls[0][0]).toMatchObject({ text: "what do we hold?", treasury: QUESTION.treasury, history: [] });
  });

  it("adds the CoinGecko credit when a CoinGecko reading was part of the run", async () => {
    const { ask } = asker({
      result: { kind: "wallet", summary: "It holds 3 coins worth $1,234." },
      steps: [holdingsStep({})],
    });
    expect(await ask(QUESTION)).toBe(`It holds 3 coins worth $1,234.\n\n${COINGECKO_ATTRIBUTION}`);
  });

  it("no credit when the CoinGecko read failed or never ran", async () => {
    expect(await asker({ result: { kind: "wallet", summary: "No luck." }, steps: [holdingsStep({ status: "failed" })] }).ask(QUESTION)).toBe("No luck.");
    expect(await asker({ reply: "Hi!" }).ask(QUESTION)).toBe("Hi!");
  });

  it("falls back to the undecided line, then to the empty line", async () => {
    expect(await asker({ undecidedLine: "Couldn't finish the checks." }).ask(QUESTION)).toBe("Couldn't finish the checks.");
    expect(await asker({}).ask(QUESTION)).toBe(CHAT_EMPTY_LINE);
  });

  it("hands over the bot message the member replied to, as an earlier assistant turn", async () => {
    const { runFn, ask } = asker({ reply: "ok" });
    await ask({ ...QUESTION, repliedTo: "It holds 3 coins." });
    expect(runFn.mock.calls[0][0].history).toEqual([{ role: "assistant", text: "It holds 3 coins." }]);
  });
});
