import { describe, expect, it, vi } from "vitest";

import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import { onboardingInstructions } from "@/features/agent/application/onboarding-prompt";
import type { OnboardingDeps } from "@/features/agent/application/onboarding-session";
import { focusTurn, type PageFocus } from "@/features/agent/domain/side-chat";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";

import { coin, snapshot } from "../../rules/domain/snapshot-builder";
import { fakeRpc } from "../../treasury/data/solana/fake-rpc";
import { failingModel, scriptedModel } from "./scripted-model";

const MULTISIG = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";
const VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";

/** The same Squad answers on both networks, so a read on the wrong network shows in the calls. */
function bothNetworks() {
  const mainnet = fakeRpc(["account-pyth-multisig"]);
  const devnet = fakeRpc(["account-pyth-multisig"]);
  const deps: OnboardingDeps = {
    rpc: {
      mainnet: createSolanaRpc({ url: "https://rpc.test", fetch: mainnet.fetch, sleep: async () => {} }),
      devnet: createSolanaRpc({ url: "https://rpc.test", fetch: devnet.fetch, sleep: async () => {} }),
    },
    getHoldings: async () => {
      throw new Error("no CoinGecko in this test");
    },
    now: () => 0,
  };
  return { deps, calls: { mainnet: mainnet.calls, devnet: devnet.calls } };
}

const focus = (network: PageFocus["network"], page: PageFocus["page"] = "dashboard"): PageFocus => ({ address: MULTISIG, network, page });
const inspect = { tool: "inspect_solana_account", input: { address: MULTISIG, network: "mainnet" } };

describe("the side chat's page treasury (runOnboarding focus)", () => {
  it("'this treasury' with no address in the message runs the tools on the page's treasury", async () => {
    const { deps } = bothNetworks();
    const run = await runOnboarding({
      text: "what is this?",
      history: [focusTurn(focus("mainnet"))],
      focus: focus("mainnet"),
      deps,
      model: () => scriptedModel([[inspect], "It is a Squads multisig."]),
    });
    expect(run.steps.map((s) => s.tool)).toEqual(["inspect_solana_account"]);
    expect(run.result).toMatchObject({ kind: "squads_multisig", address: MULTISIG, network: "mainnet", vaultAddress: VAULT });
  });

  it("a devnet page reads devnet only, even when the model asks for mainnet", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({
      text: "what is this?",
      history: [focusTurn(focus("devnet"))],
      focus: focus("devnet"),
      deps,
      model: () => scriptedModel([[inspect], "It is a Squads multisig."]),
    });
    expect(calls.mainnet).toEqual([]);
    expect(run.result).toMatchObject({ kind: "squads_multisig", network: "devnet" });
  });

  it("the focus alone lets the tools read the page's address, even if the history lost the context turn", async () => {
    const { deps } = bothNetworks();
    const run = await runOnboarding({ text: "what is this?", focus: focus("mainnet"), deps, model: () => scriptedModel([[inspect], "A multisig."]) });
    expect(run.steps).toHaveLength(1);
    expect(run.steps[0]).toMatchObject({ status: "done" });
  });

  it("without a focus the tools refuse an address the user never wrote (nothing changed for the home chat)", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({ text: "what is this?", deps, model: () => scriptedModel(["Paste an address."]) });
    expect(run.steps).toEqual([]);
    expect(calls.mainnet).toEqual([]);
    expect(calls.devnet).toEqual([]);
  });

  it("an address pasted in the message is still what the turn checks, with its own network pin", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({ text: MULTISIG, network: "devnet", focus: focus("mainnet"), deps, model: () => scriptedModel([[{ tool: "extract_candidates", input: {} }], [inspect], "ok"]) });
    expect(calls.mainnet).toEqual([]);
    expect(run.result).toMatchObject({ network: "devnet" });
  });

  it("pasting the page's own address on its devnet page keeps devnet: mainnet is never read", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({
      text: MULTISIG,
      focus: focus("devnet"),
      deps,
      model: () => scriptedModel([[{ tool: "extract_candidates", input: {} }], [inspect], "A multisig."]),
    });
    expect(calls.mainnet).toEqual([]);
    expect(run.result).toMatchObject({ kind: "squads_multisig", address: MULTISIG, network: "devnet" });
  });

  it("the deterministic checks keep the page's network too when the model is offline", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({ text: MULTISIG, focus: focus("devnet"), deps, model: () => failingModel() });
    expect(calls.mainnet).toEqual([]);
    expect(run.result).toMatchObject({ network: "devnet" });
  });

  it("the page address named together with another address keeps its devnet pin, so devnet is decided, not undecided", async () => {
    const { deps, calls } = bothNetworks();
    const other = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
    // The checks stop at the first watchable address: the page's, read on devnet only.
    const run = await runOnboarding({ text: `${MULTISIG} and ${other}`, focus: focus("devnet"), deps, model: () => failingModel() });
    expect(run.undecidedLine).toBeUndefined();
    expect(run.result).toMatchObject({ kind: "squads_multisig", address: MULTISIG, network: "devnet" });
    expect(calls.mainnet).toEqual([]);
  });

  it("when the model reads both, each address keeps its own pin: the page's on devnet, the other mainnet first", async () => {
    const { deps, calls } = bothNetworks();
    const other = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
    const run = await runOnboarding({
      text: `${MULTISIG} and ${other}`,
      focus: focus("devnet"),
      deps,
      model: () =>
        scriptedModel([
          [{ tool: "extract_candidates", input: {} }],
          [inspect, { tool: "inspect_solana_account", input: { address: other, network: "mainnet" } }],
          "Two accounts.",
        ]),
    });
    expect(run.undecidedLine).toBeUndefined();
    expect(run.result).toMatchObject({ address: MULTISIG, network: "devnet" });
    expect(calls.devnet.length).toBeGreaterThan(0);
    expect(calls.mainnet.length).toBeGreaterThan(0);
  });

  it("a Squad card's network pins the pasted address next to the page's: each keeps its own", async () => {
    const { deps, calls } = bothNetworks();
    const other = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
    const run = await runOnboarding({ text: `${MULTISIG} ${other}`, network: "mainnet", focus: focus("devnet"), deps, model: () => failingModel() });
    // Both are in the message, so the card's network pins both; the page pin does not override it.
    expect(calls.devnet).toEqual([]);
    expect(run.result).toMatchObject({ network: "mainnet" });
  });

  it("a different address pasted on a devnet page is not pinned: it is read mainnet first, as at home", async () => {
    const { deps, calls } = bothNetworks();
    const other = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
    await runOnboarding({ text: other, focus: focus("devnet"), deps, model: () => failingModel() });
    expect(calls.mainnet.length).toBeGreaterThan(0);
  });

  it("the prompt says which page the user is on, and only with a focus", () => {
    const withPage = onboardingInstructions("follow_up", { page: focus("devnet", "rules") });
    expect(withPage).toContain("Rules page");
    expect(withPage).toContain(MULTISIG);
    expect(withPage).toContain("devnet");
    expect(onboardingInstructions("follow_up")).not.toContain("side chat");
  });
});

describe("a price-level rule compiled in the side chat on a treasury's page (user, 2026-12-06, review)", () => {
  const USDT = { symbol: "USDT", mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6 };
  /** The treasury as Save's guard reads it: SOL at this price, 20% of a $10,000 treasury. */
  const solAt = (priceUsd: number): RuleSnapshot => snapshot({ coins: [coin({ symbol: "SOL", sharePct: 20, priceUsd }), coin({ symbol: "USDC", sharePct: 80, stable: true, priceUsd: 1 })] });
  const level = (over: Record<string, unknown> = {}) => ({ type: "metric", signal: "coin_price_usd", coin: "SOL", threshold: 57, ...over });
  const REACHES = { outcome: "rule", text: "if SOL reaches $57, swap 50% of it for USDT", mode: "all", terms: [level()], onBreak: { from: "SOL", to: "USDT", percent: 50 } };
  const ABOVE = { outcome: "rule", text: "tell us if SOL goes above $57", mode: "all", terms: [level({ op: "<=" })] };

  function withSnapshot(read: () => Promise<RuleSnapshot>) {
    const { deps } = bothNetworks();
    const ruleSnapshot = vi.fn(read);
    const holdingsSnapshot = vi.fn(async () => {
      throw new Error("the side chat on a page compiles on the rule snapshot, not on these holdings");
    });
    return { deps: { ...deps, ruleSnapshot, holdingsSnapshot, resolveToken: async () => ({ ok: true as const, token: USDT }) } satisfies OnboardingDeps, ruleSnapshot, holdingsSnapshot };
  }
  /** null: the page chip was removed, so no treasury is in scope. */
  const compile = (deps: OnboardingDeps, input: Record<string, unknown>, page: PageFocus | null = focus("mainnet", "rules")) =>
    runOnboarding({ text: String(input.text), history: page ? [focusTurn(page)] : [], focus: page ?? undefined, action: "rule", deps, model: () => scriptedModel([[{ tool: "compile_rule", input }], "Here's the rule."]) });

  it("takes the direction of \"reaches $X\" from the snapshot Save holds the rule to, read for the page's treasury", async () => {
    const { deps, ruleSnapshot, holdingsSnapshot } = withSnapshot(async () => solAt(60));
    const run = await compile(deps, REACHES);
    expect(ruleSnapshot).toHaveBeenCalledWith({ address: MULTISIG, network: "mainnet" }, { needsHistory: false });
    expect(holdingsSnapshot).not.toHaveBeenCalled();
    expect(run.ruleProposals).toEqual([expect.objectContaining({ status: "compiled", check: expect.objectContaining({ terms: [expect.objectContaining({ op: ">", threshold: 57 })], onBreak: expect.objectContaining({ kind: "swap" }) }) })]);
  });

  it("refuses a rule that is already broken on it, in Save's words, so no Add rule card is shown that Save would reject", async () => {
    const { deps } = withSnapshot(async () => solAt(60));
    const run = await compile(deps, ABOVE);
    expect(run.ruleProposals).toEqual([expect.objectContaining({ status: "unsupported", reason: "SOL is already $60, above $57: this rule would break at once, so there is nothing to wait for." })]);
    // Below the level the same rule holds and is offered.
    expect((await compile(withSnapshot(async () => solAt(50)).deps, ABOVE)).ruleProposals).toEqual([expect.objectContaining({ status: "compiled" })]);
  });

  it("judges the whole check, with its mode: an 'any' rule with another holding term is not refused", async () => {
    const either = { outcome: "rule", text: "tell us if SOL goes above $57 or SOL is over 40% of the treasury", mode: "any", terms: [level({ op: "<=" }), { type: "metric", signal: "coin_share", coin: "SOL", op: "<=", threshold: 40 }] };
    const { deps } = withSnapshot(async () => solAt(60));
    expect((await compile(deps, either)).ruleProposals).toEqual([expect.objectContaining({ status: "compiled" })]);
  });

  it("reads the price history when the rule has a 7-day term, as Save does", async () => {
    const withWeek = { outcome: "rule", text: "tell us if SOL goes above $57 or drops 10% in 7d", mode: "any", terms: [level({ op: "<=" }), { type: "metric", signal: "coin_change", coin: "SOL", window: "7d", op: ">", threshold: -10 }] };
    const { deps, ruleSnapshot } = withSnapshot(async () => solAt(50));
    await compile(deps, withWeek);
    expect(ruleSnapshot).toHaveBeenCalledWith({ address: MULTISIG, network: "mainnet" }, { needsHistory: true });
  });

  it("refuses when the snapshot can't be read, as Save does", async () => {
    const { deps } = withSnapshot(async () => {
      throw new Error("CoinGecko down");
    });
    const run = await compile(deps, ABOVE);
    expect(run.ruleProposals).toEqual([expect.objectContaining({ status: "unsupported", reason: expect.stringContaining("can't read SOL's current price") })]);
  });

  it("reads nothing for a rule with no price level", async () => {
    const { deps, ruleSnapshot } = withSnapshot(async () => solAt(60));
    const stable = { outcome: "rule", text: "keep at least 30% in stablecoins", mode: "all", terms: [{ type: "metric", signal: "stable_share", op: ">=", threshold: 30 }] };
    expect((await compile(deps, stable)).ruleProposals).toEqual([expect.objectContaining({ status: "compiled" })]);
    expect(ruleSnapshot).not.toHaveBeenCalled();
  });

  it("without the page (no treasury in scope) nothing changes: no snapshot is read and the check waits for the rule card", async () => {
    const { deps, ruleSnapshot } = withSnapshot(async () => solAt(60));
    expect((await compile(deps, ABOVE, null)).ruleProposals).toEqual([expect.objectContaining({ status: "compiled" })]);
    expect((await compile(deps, REACHES, null)).ruleProposals).toEqual([expect.objectContaining({ status: "unsupported", reason: expect.stringContaining("can't read SOL's current price") })]);
    expect(ruleSnapshot).not.toHaveBeenCalled();
  });
});
