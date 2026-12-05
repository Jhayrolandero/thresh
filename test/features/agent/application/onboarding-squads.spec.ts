import { describe, expect, it } from "vitest";

import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import { createOnboardingSession, type OnboardingDeps, type SquadsChatDeps } from "@/features/agent/application/onboarding-session";
import { SQUADS_FOUND_LINE, SQUADS_LOGIN_LINE, SQUADS_UNKNOWN_LINE } from "@/features/agent/domain/member-squads";
import type { MemberSquad } from "@/features/treasury/data/solana/member-squads";
import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";

import { fakeRpc } from "../../treasury/data/solana/fake-rpc";
import { failingModel, scriptedModel } from "./scripted-model";

const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const MAINNET_SQUAD: MemberSquad = { multisig: "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8", network: "mainnet", threshold: 2, voterCount: 3, memberCount: 3, permissions: 7 };
const DEVNET_SQUAD: MemberSquad = { multisig: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc", network: "devnet", threshold: 1, voterCount: 1, memberCount: 2, permissions: 1 };

function deps(wallet: string | null, squads: SquadsChatDeps | undefined): OnboardingDeps & { searched: string[] } {
  const searched: string[] = [];
  const rpc = createSolanaRpc({ url: "https://rpc.test", fetch: fakeRpc([]).fetch, sleep: async () => {} });
  return {
    rpc: { mainnet: rpc, devnet: rpc },
    getHoldings: async (address) => ({ address, holdingCount: 4, totalValueUsd: 12_345, attribution: COINGECKO_ATTRIBUTION }),
    now: () => 0,
    wallet,
    squads: squads && {
      ...squads,
      search: (network, w, signal) => {
        searched.push(`${network}:${w}`);
        return squads.search(network, w, signal);
      },
    },
    searched,
  };
}

const byNetwork = (found: Partial<Record<SolanaNetwork, MemberSquad[]>>, complete: Partial<Record<SolanaNetwork, boolean>> = {}): SquadsChatDeps => ({
  search: async (network) => ({ squads: found[network] ?? [], complete: complete[network] ?? true }),
  watched: async (vaults) => vaults.filter((v) => v.address === deriveSquadsVault(MAINNET_SQUAD.multisig)).map((v) => ({ ...v, label: "Ops" })),
});

describe("find my Squads (runOnboarding with a scripted model)", () => {
  it("logged in: the model calls find_my_squads once, both networks are searched, the cards carry role, value and watched", async () => {
    const d = deps(WALLET, byNetwork({ mainnet: [MAINNET_SQUAD], devnet: [DEVNET_SQUAD] }));
    const model = scriptedModel([[{ tool: "find_my_squads", input: {} }], "should not be asked"]);
    const run = await runOnboarding({ text: "find my squads", deps: d, model: () => model });

    expect(model.doStreamCalls).toHaveLength(1);
    expect(model.doStreamCalls[0].tools?.map((t) => t.name)).toEqual(["find_my_squads"]);
    expect(d.searched.sort()).toEqual([`devnet:${WALLET}`, `mainnet:${WALLET}`]);
    expect(run.reply).toBe(SQUADS_FOUND_LINE);
    expect(run.result).toBeNull();
    expect(run.squads).toEqual({
      status: "found",
      wallet: WALLET,
      complete: true,
      squads: [
        {
          multisig: MAINNET_SQUAD.multisig,
          vault: deriveSquadsVault(MAINNET_SQUAD.multisig),
          network: "mainnet",
          threshold: 2,
          voters: 3,
          role: "votes",
          label: "Ops",
          watched: true,
          holdings: { status: "ok", valueUsd: 12_345, coinCount: 4 },
        },
        {
          multisig: DEVNET_SQUAD.multisig,
          vault: deriveSquadsVault(DEVNET_SQUAD.multisig),
          network: "devnet",
          threshold: 1,
          voters: 1,
          role: "proposes only",
          label: null,
          watched: false,
          holdings: { status: "devnet" },
        },
      ],
    });
    expect(run.steps.filter((s) => s.status === "done").map((s) => s.tool)).toEqual(["find_my_squads", "get_holdings"]);
  });

  it("logged out: nothing is read, Thresh asks to connect", async () => {
    const d = deps(null, byNetwork({ mainnet: [MAINNET_SQUAD] }));
    const run = await runOnboarding({ text: "find my squads", deps: d, model: () => scriptedModel([[{ tool: "find_my_squads", input: {} }]]) });
    expect(run.squads).toEqual({ status: "login_required" });
    expect(run.reply).toBe(SQUADS_LOGIN_LINE);
    expect(d.searched).toEqual([]);
  });

  it("a partial read with nothing found never says 'no Squads'", async () => {
    const d = deps(WALLET, byNetwork({}, { devnet: false }));
    const run = await runOnboarding({ text: "find my squads", deps: d, model: () => scriptedModel([[{ tool: "find_my_squads", input: {} }]]) });
    expect(run.squads).toMatchObject({ status: "found", complete: false, squads: [] });
    expect(run.reply).toBe(SQUADS_UNKNOWN_LINE);
  });

  it("a plain question with squads wired: the tool is offered but not called, the answer is the model's", async () => {
    const d = deps(WALLET, byNetwork({ mainnet: [MAINNET_SQUAD] }));
    const run = await runOnboarding({ text: "what is a Squads multisig?", deps: d, model: () => scriptedModel(["A shared wallet."]) });
    expect(run.reply).toBe("A shared wallet.");
    expect(run.squads).toBeUndefined();
    expect(d.searched).toEqual([]);
  });

  it("the model is offline: a request for 'my squads' still runs the search", async () => {
    const d = deps(WALLET, byNetwork({ devnet: [DEVNET_SQUAD] }));
    const run = await runOnboarding({ text: "show me my squads", deps: d, model: () => failingModel() });
    expect(run.agent).toBe("offline");
    expect(run.squads).toMatchObject({ status: "found", squads: [{ multisig: DEVNET_SQUAD.multisig }] });
  });
});

describe("a search that times out on one network keeps the other network's Squads", () => {
  /** A devnet read that never answers and ignores its signal, like a hung public RPC. */
  const hungDevnet: SquadsChatDeps = {
    ...byNetwork({ mainnet: [MAINNET_SQUAD] }),
    search: (network) => (network === "devnet" ? new Promise(() => {}) : Promise.resolve({ squads: [MAINNET_SQUAD], complete: true })),
  };

  it("returns mainnet's Squads with complete: false when devnet runs out of time", async () => {
    const session = createOnboardingSession({ latest: "find my squads" }, deps(WALLET, hungDevnet), undefined, undefined, undefined, { squadsTimeoutMs: 50 });
    session.findMySquads("agent");
    const outcome = await session.squadsOutcome();
    expect(outcome).toMatchObject({ status: "found", complete: false, squads: [{ multisig: MAINNET_SQUAD.multisig, network: "mainnet" }] });
  });

  it("a search that rejects on one network keeps the other's too", async () => {
    const failing: SquadsChatDeps = {
      ...hungDevnet,
      search: (network) => (network === "devnet" ? Promise.reject(new Error("rpc down")) : Promise.resolve({ squads: [MAINNET_SQUAD], complete: true })),
    };
    const session = createOnboardingSession({ latest: "find my squads" }, deps(WALLET, failing));
    session.findMySquads("agent");
    expect(await session.squadsOutcome()).toMatchObject({ status: "found", complete: false, squads: [{ network: "mainnet" }] });
  });

  it("nothing found before the time ran out is still an incomplete, empty result", async () => {
    const none: SquadsChatDeps = { ...hungDevnet, search: () => new Promise(() => {}) };
    const session = createOnboardingSession({ latest: "find my squads" }, deps(WALLET, none), undefined, undefined, undefined, { squadsTimeoutMs: 30 });
    session.findMySquads("agent");
    expect(await session.squadsOutcome()).toEqual({ status: "found", wallet: WALLET, complete: false, squads: [] });
  });

  it("the caller going away may return nothing", async () => {
    const caller = new AbortController();
    const session = createOnboardingSession({ latest: "find my squads" }, deps(WALLET, hungDevnet), undefined, undefined, undefined, { callerSignal: caller.signal });
    session.findMySquads("agent");
    caller.abort();
    expect(await session.squadsOutcome()).toEqual({ status: "found", wallet: WALLET, complete: false, squads: [] });
  });
});
