import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";

import { candidatesText, chooseFrom, pickStarterRules, shuffled } from "@/features/rules/application/pick-starter-rules";
import { starterCandidates, starterRules } from "@/features/rules/domain/starter-rules";

import { coin, snapshot } from "../domain/snapshot-builder";
import { JITO_LIKE, NO_HOLDINGS } from "../domain/starter-snapshots";

const usage = { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } };
const SNAPSHOT = JITO_LIKE;
const POOL = starterCandidates(SNAPSHOT);
const ALL_IDS = POOL.map((c) => c.id);
const texts = (rules: { text: string }[]) => rules.map((r) => r.text);
const textOf = (id: string) => POOL.find((c) => c.id === id)!.text;

/** A model that makes one pick_rules call with this input, and remembers the prompts. */
function pickingModel(input: unknown) {
  const prompts: unknown[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(options.prompt);
      return {
        content: [{ type: "tool-call", toolCallId: "c1", toolName: "pick_rules", input: JSON.stringify(input) }],
        finishReason: { unified: "tool-calls", raw: "tool_calls" },
        usage,
        warnings: [],
      } as never;
    },
  });
  return { model: () => model, prompts };
}

describe("pickStarterRules", () => {
  it("shows the candidates the model picked, in pool order", async () => {
    const { model } = pickingModel({ ids: ["pay-large", "stable-floor", "price-top-7d", "mix-cap-40"] });
    const rules = await pickStarterRules({ snapshot: SNAPSHOT, model });
    expect(texts(rules)).toEqual(["mix-cap-40", "stable-floor", "price-top-7d", "pay-large"].map(textOf));
    // The text and check are the candidate's own: the model never writes one.
    for (const rule of rules) expect(POOL.some((c) => c.text === rule.text && JSON.stringify(c.check) === JSON.stringify(rule.check))).toBe(true);
  });

  it("drops unknown and repeated ids and fills up from the deterministic pick", async () => {
    const { model } = pickingModel({ ids: ["pay-large", "made-up", "pay-large", "Mix"] });
    const rules = await pickStarterRules({ snapshot: SNAPSHOT, model });
    expect(rules).toHaveLength(4);
    expect(new Set(texts(rules)).size).toBe(4);
    expect(texts(rules)).toContain(textOf("pay-large"));
    // The three fill-ins are the first of the deterministic pick not chosen yet.
    const fills = texts(starterRules(SNAPSHOT)).filter((t) => t !== textOf("pay-large")).slice(0, 3);
    expect(texts(rules)).toEqual(expect.arrayContaining(fills));
  });

  it("takes only the first four when the model sends more", async () => {
    const { model } = pickingModel({ ids: ALL_IDS });
    expect(texts(await pickStarterRules({ snapshot: SNAPSHOT, model }))).toEqual(ALL_IDS.slice(0, 4).map(textOf));
  });

  it("falls back to starterRules when the model errors", async () => {
    const model = () => new MockLanguageModelV4({ doGenerate: async () => Promise.reject(new Error("proxy down")) });
    expect(await pickStarterRules({ snapshot: SNAPSHOT, model })).toEqual(starterRules(SNAPSHOT));
  });

  it("falls back when no model is configured", async () => {
    const model = () => {
      throw new Error("no key");
    };
    expect(await pickStarterRules({ snapshot: SNAPSHOT, model })).toEqual(starterRules(SNAPSHOT));
  });

  it("falls back when the model does not call the tool or sends something unreadable", async () => {
    expect(await pickStarterRules({ snapshot: SNAPSHOT, model: pickingModel({ ids: "all of them" }).model })).toEqual(starterRules(SNAPSHOT));
    const text = new MockLanguageModelV4({
      doGenerate: async () => ({ content: [{ type: "text", text: "sure" }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] }) as never,
    });
    expect(await pickStarterRules({ snapshot: SNAPSHOT, model: () => text })).toEqual(starterRules(SNAPSHOT));
  });

  it("falls back when the model does not answer in time", async () => {
    const stalling = new MockLanguageModelV4({
      doGenerate: ({ abortSignal }) =>
        new Promise((_, reject) => {
          abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
        }),
    });
    expect(await pickStarterRules({ snapshot: SNAPSHOT, model: () => stalling, timeoutMs: 30 })).toEqual(starterRules(SNAPSHOT));
  });

  it("lists the candidates in the order the random source gives, with the holdings", async () => {
    const low = pickingModel({ ids: ALL_IDS });
    await pickStarterRules({ snapshot: SNAPSHOT, model: low.model, random: () => 0 });
    const high = pickingModel({ ids: ALL_IDS });
    await pickStarterRules({ snapshot: SNAPSHOT, model: high.model, random: () => 0.999 });
    const prompt = (p: unknown[]) => JSON.stringify(p[0]);
    const quoted = (random: () => number) => JSON.stringify(candidatesText(shuffled(POOL, random))).slice(1, -1);
    expect(prompt(low.prompts)).toContain(quoted(() => 0));
    expect(prompt(high.prompts)).toContain(quoted(() => 0.999));
    expect(quoted(() => 0)).not.toBe(quoted(() => 0.999));
    expect(prompt(low.prompts)).toContain("JTO 83%");
    expect(prompt(low.prompts)).toContain("Pick exactly 4 distinct ids");
  });

  it("no holdings: the fallback rules, no model call", async () => {
    const { model, prompts } = pickingModel({ ids: [] });
    expect(await pickStarterRules({ snapshot: NO_HOLDINGS, model })).toEqual(starterRules(NO_HOLDINGS));
    expect(prompts).toHaveLength(0);
  });

  it("a pool of four or fewer has nothing to choose: no model call", async () => {
    const small = snapshot({ coins: [coin({ symbol: "USDC", sharePct: 100, stable: true })] });
    expect(starterCandidates(small).length).toBeLessThanOrEqual(4);
    const { model, prompts } = pickingModel({ ids: [] });
    expect(await pickStarterRules({ snapshot: small, model })).toEqual(starterRules(small));
    expect(prompts).toHaveLength(0);
  });
});

describe("shuffled", () => {
  it("is a permutation, the same for the same random source, and leaves the input alone", () => {
    const input = [1, 2, 3, 4, 5, 6];
    expect(shuffled(input, () => 0)).not.toEqual(input);
    expect([...shuffled(input, () => 0)].sort()).toEqual(input);
    expect(shuffled(input, () => 0.3)).toEqual(shuffled(input, () => 0.3));
    expect(input).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("chooseFrom", () => {
  it("never returns more than the pool has", () => {
    expect(chooseFrom(POOL.slice(0, 2), ["pay-large"])).toHaveLength(2);
  });
});

describe("candidatesText", () => {
  it("one line per candidate with the text quoted", () => {
    expect(candidatesText(POOL.slice(0, 1))).toBe('mix-cap-40 | Mix | "No single coin above 40% of the treasury"');
  });
});
