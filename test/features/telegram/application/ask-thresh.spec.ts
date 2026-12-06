import { describe, expect, it, vi } from "vitest";

import type { OnboardingRun, RunOnboardingInput } from "@/features/agent/application/onboarding-agent";
import type { OnboardStep } from "@/features/agent/domain/onboarding";
import { CHAT_EMPTY_LINE } from "@/features/agent/domain/onboarding-copy";
import { createAskThresh, type GroupAnswer, type GroupQuestion } from "@/features/telegram/application/ask-thresh";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";

import type { RuleSnapshot } from "@/features/rules/domain/snapshot";

import { coin, snapshot } from "../../rules/domain/snapshot-builder";
import { WALLET, stableRuleAction } from "./fakes";

const TREASURY = { id: "11111111-1111-4111-8111-111111111111", label: "Studio treasury", address: WALLET, network: "mainnet" as const };
const QUESTION = { text: "what do we hold?", treasuries: [TREASURY] };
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
  // One treasury in the question is never a choice.
  return { runFn, ask: createAskThresh({ run: runFn, runInput }) as (question: GroupQuestion) => Promise<GroupAnswer> };
}

describe("createAskThresh", () => {
  it("runs Thresh scoped to the treasury and sends the answer", async () => {
    const { runFn, ask } = asker({ reply: "A multisig needs several approvals." });
    expect(await ask(QUESTION)).toEqual({ text: "A multisig needs several approvals.", actions: [], notes: [], changeRequested: false, treasuryId: TREASURY.id });
    expect(runFn.mock.calls[0][0]).toMatchObject({ text: "what do we hold?", treasury: { address: WALLET, network: "mainnet" }, history: [], propose: true });
  });

  it("hands the chat's remembered conversation to the agent as history, then the replied-to bot message when it is not already there", async () => {
    const remembered = [
      { role: "user" as const, text: "suggest a rule for my squad" },
      { role: "assistant" as const, text: "What should it watch for?" },
    ];
    const { runFn, ask } = asker({ reply: "ok" });
    await ask({ ...QUESTION, text: "anything", history: remembered });
    expect(runFn.mock.calls[0][0].history).toEqual(remembered);

    await ask({ ...QUESTION, text: "anything", history: remembered, repliedTo: "An alert: SOL fell 12%." });
    expect(runFn.mock.calls[1][0].history).toEqual([...remembered, { role: "assistant", text: "An alert: SOL fell 12%." }]);

    await ask({ ...QUESTION, text: "anything", history: remembered, repliedTo: "What should it watch for?" });
    expect(runFn.mock.calls[2][0].history).toEqual(remembered);
  });

  it("adds the CoinGecko credit when a CoinGecko reading was part of the run", async () => {
    const { ask } = asker({
      result: { kind: "wallet", summary: "It holds 3 coins worth $1,234." },
      steps: [holdingsStep({})],
    });
    expect((await ask(QUESTION)).text).toBe(`It holds 3 coins worth $1,234.\n\n${COINGECKO_ATTRIBUTION}`);
  });

  it("credits CoinGecko on a market answer too (prices, news, payments, rules), whatever tool read it", async () => {
    for (const tool of ["coin_market", "coin_news", "market_overview", "treasury_transfers", "rule_status"] as const) {
      const { ask } = asker({ reply: "SOL is $57.54.", steps: [holdingsStep({ tool, id: tool })] });
      expect((await ask(QUESTION)).text).toBe(`SOL is $57.54.\n\n${COINGECKO_ATTRIBUTION}`);
    }
  });

  it("shows the credit once when the model wrote it in its answer too", async () => {
    const { ask } = asker({ reply: `SOL is $57.54.\n\n${COINGECKO_ATTRIBUTION}`, steps: [holdingsStep({ tool: "coin_market", id: "m" })] });
    expect((await ask(QUESTION)).text).toBe(`SOL is $57.54.\n\n${COINGECKO_ATTRIBUTION}`);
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

    it("a choice of rules goes on as plain data, counts as a change request, and its text is not the answer", async () => {
      const ruleChoice = { action: "vote" as const, network: "mainnet" as const, rules: [{ id: "a", text: "Keep SOL under 40%" }, { id: "b", text: "Keep any single coin under 25%" }] };
      const { ask } = asker({ reply: "I'll draft one for both.", ruleChoice, changeRequested: true });
      expect(await ask(QUESTION)).toEqual({ text: "I'll draft one for both.", actions: [], notes: [], changeRequested: true, ruleChoice, treasuryId: TREASURY.id });
    });

    it("keeps the agent's tool trace on the answer (for the workflow step's output), with or without proposals", async () => {
      const trace = [{ step: 0, offered: ["list_rules"] }, { step: 0, tool: "list_rules", status: "ok" as const }, { step: 1, offered: ["choose_rule"] }];
      const { ask } = asker({ reply: "Two rules are broken.", trace });
      expect(await ask(QUESTION)).toEqual({ text: "Two rules are broken.", actions: [], notes: [], changeRequested: false, treasuryId: TREASURY.id, trace });
      const withProposal = asker({ reply: "Here.", actions: [stableRuleAction()], trace });
      expect((await withProposal.ask(QUESTION)).trace).toEqual(trace);
    });

    it("passes the agent's proposals on, with the model's words kept apart", async () => {
      const { ask } = asker({ reply: "Here's the rule.", actions: [rule, rename] });
      expect(await ask(QUESTION)).toEqual({ text: "Here's the rule.", actions: [rule, rename], notes: [], changeRequested: true, treasuryId: TREASURY.id });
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
      const ask = createAskThresh({ run: runFn, runInput: { deps: {} as never, model: (() => ({})) as never }, heldCoins: async () => new Set(["SOL", "USDC"]) }) as (question: GroupQuestion) => Promise<GroupAnswer>;
      expect(await ask(QUESTION)).toEqual({ text: "Not added: \"keep BONK under 10%\". This treasury doesn't hold BONK, so there is nothing to check.", actions: [], notes: [], changeRequested: true, treasuryId: TREASURY.id });
    });

    describe("a proposed price level", () => {
      const level = (op: "<" | ">") => ({ ...rule, text: "if SOL reaches $57", check: { version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", coin: "SOL", op, threshold: 57 }] } as never });
      const mixed = { ...rule, text: "SOL under $57 or at most 40% of it", check: { version: 1, mode: "any", terms: [{ type: "metric", signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }, { type: "metric", signal: "coin_share", coin: "SOL", op: "<=", threshold: 40 }] } as never };
      const treasury = (price: number, sharePct = 20) => snapshot({ coins: [coin({ symbol: "SOL", sharePct, priceUsd: price }), coin({ symbol: "USDC", sharePct: 100 - sharePct, stable: true, priceUsd: 1 })] });
      const askWith = (action: typeof rule, read?: () => Promise<RuleSnapshot>) => {
        const runFn = vi.fn(async () => ({ result: null, agent: "answered" as const, steps: [], ruleProposals: [], reply: "ok", actions: [action] }));
        return createAskThresh({ run: runFn, runInput: { deps: {} as never, model: (() => ({})) as never }, heldCoins: async () => new Set(["SOL", "USDC"]), ...(read ? { snapshot: read } : {}) }) as (question: GroupQuestion) => Promise<GroupAnswer>;
      };

      it("is kept while the price is still short of the level", async () => {
        expect((await askWith(level("<"), async () => treasury(55))(QUESTION)).actions).toHaveLength(1);
      });

      it("is dropped when the price is already past it, with the reason", async () => {
        const answer = await askWith(level("<"), async () => treasury(57.3))(QUESTION);
        expect(answer.actions).toEqual([]);
        expect(answer.text).toBe('Not added: "if SOL reaches $57". SOL is already $57.30, above $57: this rule would break at once, so there is nothing to wait for.');
      });

      it("a price-level OR share rule is judged on the whole check: dropped only when both fail", async () => {
        expect((await askWith(mixed, async () => treasury(60, 100))(QUESTION)).actions).toEqual([]);
        expect((await askWith(mixed, async () => treasury(60, 20))(QUESTION)).actions).toHaveLength(1);
      });

      it("is dropped when the treasury can't be read or no snapshot source is wired", async () => {
        for (const ask of [askWith(level("<"), async () => Promise.reject(new Error("down"))), askWith(level("<"))]) {
          const answer = await ask(QUESTION);
          expect(answer.actions).toEqual([]);
          expect(answer.text).toContain("can't read SOL's current price");
        }
      });
    });

    it("keeps a rule when the holdings can't be read, as the web does", async () => {
      const runFn = vi.fn(async () => ({ result: null, agent: "answered" as const, steps: [], ruleProposals: [], reply: "ok", actions: [rule] }));
      const ask = createAskThresh({ run: runFn, runInput: { deps: {} as never, model: (() => ({})) as never }, heldCoins: async () => Promise.reject(new Error("CoinGecko down")) }) as (question: GroupQuestion) => Promise<GroupAnswer>;
      expect((await ask(QUESTION)).actions).toEqual([rule]);
    });
  });

  describe("a group with several treasuries", () => {
    const OPS = { id: "22222222-2222-4222-8222-222222222222", label: "Ops Squad", address: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc", network: "devnet" as const };
    const BOTH = { text: "keep 30% in stablecoins", treasuries: [TREASURY, OPS] };
    function chooser(positions: number[] | Error) {
      const resolve = vi.fn(async () => {
        if (positions instanceof Error) throw positions;
        return positions;
      });
      const runFn = vi.fn<(input: RunOnboardingInput) => Promise<OnboardingRun>>(async () => ({ result: null, agent: "answered", steps: [], ruleProposals: [], reply: "ok" }));
      const ask = createAskThresh({ run: runFn, runInput: { deps: {} as never, model: (() => ({})) as never }, resolve });
      return { resolve, runFn, ask };
    }

    it("hands the remembered conversation to the treasury choice too, so a terse follow-up can be settled by it", async () => {
      const { resolve, ask } = chooser([1]);
      const remembered = [{ role: "user" as const, text: "suggest a rule for Ops Squad" }, { role: "assistant" as const, text: "What should it watch for?" }];
      await ask({ ...BOTH, text: "anything", history: remembered, repliedTo: "An alert from Ops Squad" });
      expect(resolve.mock.calls[0]).toEqual([expect.objectContaining({ history: [...remembered, { role: "assistant", text: "An alert from Ops Squad" }] })]);
    });

    it("one clear pick: runs Thresh for that treasury only, and the answer says which", async () => {
      const { runFn, ask, resolve } = chooser([1]);
      expect(await ask(BOTH)).toMatchObject({ text: "ok", treasuryId: OPS.id });
      expect(runFn.mock.calls[0][0].treasury).toEqual({ address: OPS.address, network: "devnet" });
      expect(resolve.mock.calls[0]).toEqual([expect.objectContaining({ text: "keep 30% in stablecoins", treasuries: [expect.objectContaining({ name: "Studio treasury" }), expect.objectContaining({ name: "Ops Squad", network: "devnet" })] })]);
    });

    it("several likely treasuries: asks which, in the model's order, and runs nothing", async () => {
      const { runFn, ask } = chooser([1, 0]);
      expect(await ask(BOTH)).toEqual({ choose: [OPS.id, TREASURY.id] });
      expect(runFn).not.toHaveBeenCalled();
    });

    it("no pick, or a model that is gone: asks about every treasury rather than guess", async () => {
      expect(await chooser([]).ask(BOTH)).toEqual({ choose: [TREASURY.id, OPS.id] });
      expect(await chooser(new Error("offline")).ask(BOTH)).toEqual({ choose: [TREASURY.id, OPS.id] });
    });

    it("the treasury of the alert replied to settles it with no model call", async () => {
      const { runFn, ask, resolve } = chooser([0, 1]);
      expect(await ask({ ...BOTH, repliedTo: "[Ops Squad] a payment", repliedToTreasuryId: OPS.id })).toMatchObject({ treasuryId: OPS.id });
      expect(resolve).not.toHaveBeenCalled();
      expect(runFn).toHaveBeenCalledTimes(1);
    });

    it("a lookup that names a treasury outside the question is ignored", async () => {
      const { ask } = chooser([0, 1]);
      expect(await ask({ ...BOTH, repliedToTreasuryId: "33333333-3333-4333-8333-333333333333" })).toEqual({ choose: [TREASURY.id, OPS.id] });
    });

    it("offers every likely treasury, however many (the handler pages them)", async () => {
      const many = Array.from({ length: 20 }, (_, i) => ({ ...OPS, id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, label: `T${i}` }));
      const { ask } = chooser([]);
      const outcome = await ask({ text: "hi", treasuries: many });
      expect("choose" in outcome && outcome.choose).toEqual(many.map((m) => m.id));
    });

    it("a treasury's full coin set goes to the model's list when it can be read; when it can't (devnet, a failure, not wired) it is marked unknown", async () => {
      const resolve = vi.fn(async () => [0]);
      const runFn = vi.fn(async () => ({ result: null, agent: "answered" as const, steps: [], ruleProposals: [], reply: "ok" }));
      const mainnet = { ...TREASURY };
      const ask = createAskThresh({
        run: runFn,
        runInput: { deps: {} as never, model: (() => ({})) as never },
        resolve,
        heldCoins: async (t) => (t.address === WALLET ? new Set(["SOL", "USDC"]) : Promise.reject(new Error("down"))),
      });
      await ask({ text: "how much SOL?", treasuries: [mainnet, OPS] });
      const [call] = resolve.mock.calls[0] as unknown as [{ treasuries: { coins: string[] | null }[] }];
      expect(call.treasuries.map((t) => t.coins)).toEqual([["SOL", "USDC"], null]);
    });
  });
});
