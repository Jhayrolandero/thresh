import { describe, expect, it, vi } from "vitest";

import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import { createOnboardingSession, type OnboardingDeps } from "@/features/agent/application/onboarding-session";
import { onboardingInstructions } from "@/features/agent/application/onboarding-prompt";
import { watchTarget } from "@/features/agent/domain/onboarding";
import { EMPTY_ACCOUNT_LINE, THRESH_WALLET_LINE } from "@/features/agent/domain/onboarding-copy";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";

import { fakeRpc } from "../../treasury/data/solana/fake-rpc";
import { failingModel, scriptedModel } from "./scripted-model";

const OWN = "HAioGt6j4sKiwTgqd2ygpiiyRLaPGuNHAFMLBREBkVwh";
const VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const MODEL_LINE = "I couldn't find a usable account at that address.";

function deps(extra: Partial<OnboardingDeps> = {}) {
  const mainnet = fakeRpc(["account-missing"]);
  const devnet = fakeRpc(["account-missing"]);
  const value: OnboardingDeps = {
    rpc: {
      mainnet: createSolanaRpc({ url: "https://rpc.test", fetch: mainnet.fetch, sleep: async () => {} }),
      devnet: createSolanaRpc({ url: "https://rpc.test", fetch: devnet.fetch, sleep: async () => {} }),
    },
    getHoldings: vi.fn(),
    now: () => 0,
    ...extra,
  };
  return { value, calls: { mainnet: mainnet.calls, devnet: devnet.calls } };
}

describe("an address with no account on either network", () => {
  it("answers with the fixed sentence, not the model's own wording", async () => {
    const { value } = deps();
    const model = scriptedModel([[{ tool: "extract_candidates", input: {} }], [{ tool: "inspect_solana_account", input: { address: OWN, network: "mainnet" } }], MODEL_LINE]);
    const run = await runOnboarding({ text: OWN, deps: value, model: () => model });
    expect(run.result).toMatchObject({ kind: "empty_account", summary: EMPTY_ACCOUNT_LINE });
    expect(watchTarget(run.result)).toBeNull();
  });

  it("says the same when the model is offline", async () => {
    const { value } = deps();
    const run = await runOnboarding({ text: OWN, deps: value, model: () => failingModel() });
    expect(run.result?.summary).toBe(EMPTY_ACCOUNT_LINE);
  });

  it("the sentence is the one the brief gave", () => {
    expect(EMPTY_ACCOUNT_LINE).toBe("This address has no SOL and no history yet, so there's nothing to watch. If you just created it, send it some SOL first.");
  });
});

describe("Thresh's own wallet", () => {
  it("is decided from the address: fixed sentence, no Watch, no network call", async () => {
    const { value, calls } = deps({ threshWallets: new Set([OWN]) });
    const model = scriptedModel([[{ tool: "extract_candidates", input: {} }], [{ tool: "inspect_solana_account", input: { address: OWN, network: "mainnet" } }], "It is a wallet you can watch."]);
    const run = await runOnboarding({ text: `watch ${OWN}`, deps: value, model: () => model });
    expect(run.result).toMatchObject({ kind: "thresh_wallet", address: OWN, summary: THRESH_WALLET_LINE });
    expect(watchTarget(run.result)).toBeNull();
    expect(calls.mainnet).toHaveLength(0);
    expect(calls.devnet).toHaveLength(0);
  });

  it("the offline checks say the same, with no network call", async () => {
    const { value, calls } = deps({ threshWallets: new Set([OWN]) });
    const run = await runOnboarding({ text: OWN, deps: value, model: () => failingModel() });
    expect(run.result).toMatchObject({ kind: "thresh_wallet", summary: THRESH_WALLET_LINE });
    expect(calls.mainnet).toHaveLength(0);
  });

  it("a real treasury pasted next to it still wins", async () => {
    const { value } = deps({ threshWallets: new Set([OWN]) });
    const run = await runOnboarding({ text: `${OWN} and ${VAULT}`, deps: value, model: () => failingModel() });
    expect(run.result?.kind).not.toBe("thresh_wallet");
  });

  it("the sentence is the one the brief gave", () => {
    expect(THRESH_WALLET_LINE).toBe("That's Thresh's own wallet (it pays fees for drafting votes), not a treasury.");
  });
});

describe("rename_treasury", () => {
  const session = (rename: OnboardingDeps["rename"], latest = "call this treasury Ops Squad") =>
    createOnboardingSession({ latest, earlier: [VAULT] }, { rpc: {} as OnboardingDeps["rpc"], getHoldings: vi.fn(), rename });

  it("does not exist unless the server wired it", () => {
    expect(session(undefined).canRename).toBe(false);
    expect(session(vi.fn()).canRename).toBe(true);
  });

  it("renames only at an address the user wrote, with a 1 to 60 character name", async () => {
    const rename = vi.fn(async (_address: string, label: string) => ({ status: "renamed" as const, label, networks: ["mainnet" as const] }));
    const s = session(rename);
    expect(await s.rename("AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx", "Ops")).toHaveProperty("refused");
    expect(await s.rename(VAULT, "   ")).toHaveProperty("refused");
    expect(await s.rename(VAULT, "x".repeat(61))).toHaveProperty("refused");
    expect(rename).not.toHaveBeenCalled();
    expect(await s.rename(VAULT, "  Ops Squad ")).toEqual({ status: "renamed", name: "Ops Squad", networks: ["mainnet"] });
    expect(rename).toHaveBeenCalledWith(VAULT, "Ops Squad");
    expect(s.renamed()).toEqual([{ label: "Ops Squad", networks: ["mainnet"] }]);
  });

  it("a treasury that is not watched is reported, never created", async () => {
    const s = session(async () => ({ status: "not_watched" as const }));
    expect(await s.rename(VAULT, "Ops")).toMatchObject({ status: "not_watched" });
    expect(s.renamed()).toEqual([]);
  });

  it("hides a driver error, and says nothing was renamed", async () => {
    const s = session(async () => Promise.reject(new Error("postgres://user:pw@host/db")));
    const out = await s.rename(VAULT, "Ops");
    expect(JSON.stringify(out)).not.toContain("postgres");
    expect(out).toHaveProperty("error");
  });

  it("runs from a follow-up turn, and is reported on the run", async () => {
    const rename = vi.fn(async (_a: string, label: string) => ({ status: "renamed" as const, label, networks: ["mainnet" as const] }));
    const { value } = deps({ rename });
    const model = scriptedModel([[{ tool: "rename_treasury", input: { address: VAULT, name: "Ops Squad" } }], "Done: it is now called Ops Squad."]);
    const run = await runOnboarding({
      text: "call this treasury Ops Squad",
      history: [
        { role: "user", text: VAULT },
        { role: "assistant", text: "This is a wallet." },
      ],
      deps: value,
      model: () => model,
    });
    expect(rename).toHaveBeenCalledWith(VAULT, "Ops Squad");
    expect(run.renamed).toEqual([{ label: "Ops Squad", networks: ["mainnet"] }]);
    expect(run.reply).toBe("Done: it is now called Ops Squad.");
  });

  it("is not available in a group chat", async () => {
    const rename = vi.fn();
    const { value } = deps({ rename });
    const model = scriptedModel(["It is a treasury."]);
    const run = await runOnboarding({ text: "rename it", deps: value, model: () => model, treasury: { address: VAULT, network: "mainnet" } });
    expect(run.renamed).toEqual([]);
    expect(rename).not.toHaveBeenCalled();
  });

  it("the instructions carry the rename guidance in address and follow-up turns only, never a name", () => {
    expect(onboardingInstructions("follow_up", { rename: true })).toContain("rename_treasury");
    expect(onboardingInstructions("address", { rename: true })).toContain("rename_treasury");
    expect(onboardingInstructions("chat", { rename: true })).not.toContain("rename_treasury");
    expect(onboardingInstructions("follow_up")).not.toContain("rename_treasury");
  });
});
