import { describe, expect, it, vi } from "vitest";

import { createAdminActions, type AdminActionDeps } from "@/features/ops/application/admin-actions";
import type { ModelTestOutcome } from "@/features/agent/application/test-model";
import type { TickSummary } from "@/features/watch/application/run-watch-tick";
import { NEW_WINDOW_MS } from "@/features/watch/domain/alert";

const NOW = Date.UTC(2026, 11, 5, 12);
const TREASURY_ID = "11111111-1111-4111-8111-111111111111";
const ALERT_ID = "22222222-2222-4222-8222-222222222222";
const VAULT = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";

class NotFound extends Error {}

function summary(over: Partial<TickSummary["treasuries"][number]> = {}): TickSummary {
  return { startedAt: NOW, durationMs: 4200, treasuries: [{ treasuryId: TREASURY_ID, address: VAULT, network: "devnet", status: "ok", alerts: 0, posted: 0, postFailed: 0, baseline: false, deferredPayments: 0, notes: [], ...over }] };
}

/** Deps where every effect is a spy; admin: whether the operator check passes. */
function setup(admin: boolean, over: Partial<AdminActionDeps> = {}) {
  const deps = {
    requireAdmin: vi.fn(async () => {
      if (!admin) throw new NotFound("404");
      return { wallet: "maya" };
    }),
    runTick: vi.fn(async () => summary()),
    leaseOf: vi.fn(async () => ({ leaseUntil: new Date(NOW - 60_000) as Date | null })),
    clearStaleLease: vi.fn(async () => true),
    retryCandidate: vi.fn(async () => ({ status: "failed_3" as const, createdAt: new Date(NOW - 60_000), linked: true })),
    setStatus: vi.fn(async () => undefined),
    now: () => NOW,
    revalidate: vi.fn(),
    registeredProviders: vi.fn((): readonly string[] => ["proxy", "openrouter"]),
    saveAiModel: vi.fn(async () => undefined),
    resetAiModel: vi.fn(async () => undefined),
    testAiModel: vi.fn(async (): Promise<ModelTestOutcome> => ({ ok: true, latencyMs: 812 })),
    invalidateAiModels: vi.fn(),
    record: vi.fn(),
    ...over,
  };
  return { deps, actions: createAdminActions(deps) };
}

const effects = (deps: ReturnType<typeof setup>["deps"]) => [
  deps.runTick,
  deps.leaseOf,
  deps.clearStaleLease,
  deps.retryCandidate,
  deps.setStatus,
  deps.revalidate,
  deps.saveAiModel,
  deps.resetAiModel,
  deps.testAiModel,
  deps.invalidateAiModels,
  deps.record,
];

describe("every admin action refuses a non-admin", () => {
  const calls: [string, (a: ReturnType<typeof setup>["actions"]) => Promise<unknown>][] = [
    ["checkNow (all)", (a) => a.checkNow(undefined)],
    ["checkNow (one treasury)", (a) => a.checkNow({ address: VAULT, network: "devnet" })],
    ["clearLease", (a) => a.clearLease({ treasuryId: TREASURY_ID })],
    ["retryPost", (a) => a.retryPost({ alertId: ALERT_ID })],
    ["saveAiModel", (a) => a.saveAiModel({ role: "agent", provider: "proxy", model: "gpt-6" })],
    ["resetAiModel", (a) => a.resetAiModel({ role: "agent" })],
    ["testAiModel", (a) => a.testAiModel({ provider: "proxy", model: "gpt-6" })],
    ["saveAiModel with garbage", (a) => a.saveAiModel("nope")],
    ["checkNow with garbage", (a) => a.checkNow({ nonsense: true })],
    ["clearLease with garbage", (a) => a.clearLease("nope")],
  ];
  it.each(calls)("%s: ends in the 404 and does nothing", async (_name, call) => {
    const { deps, actions } = setup(false);
    await expect(call(actions)).rejects.toBeInstanceOf(NotFound);
    expect(deps.requireAdmin).toHaveBeenCalledTimes(1);
    for (const effect of effects(deps)) expect(effect).not.toHaveBeenCalled();
  });

  it("the check runs before the input is even read (a non-admin learns nothing from the answer)", async () => {
    const { actions } = setup(false);
    await expect(actions.clearLease("not an object")).rejects.toBeInstanceOf(NotFound);
  });
});

describe("Check now", () => {
  it("runs a tick for every treasury, refreshes the page and says what it did", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.checkNow(undefined)).toEqual({ ok: true, message: "Checked 1 treasury in 4 s · 0 new alerts · 0 posted." });
    expect(deps.runTick).toHaveBeenCalledWith(undefined);
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });
  it("limits the tick to one treasury when given one", async () => {
    const { deps, actions } = setup(true);
    await actions.checkNow({ address: VAULT, network: "devnet" });
    expect(deps.runTick).toHaveBeenCalledWith({ address: VAULT, network: "devnet" });
  });
  it("refuses an address or network that is not valid, without running anything", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.checkNow({ address: "nope", network: "devnet" })).toMatchObject({ ok: false });
    expect(await actions.checkNow({ address: VAULT, network: "testnet" })).toMatchObject({ ok: false });
    expect(deps.runTick).not.toHaveBeenCalled();
  });
  it("reports a failed treasury and shows no error text from the failure", async () => {
    const { actions } = setup(true, { runTick: vi.fn(async () => summary({ status: "error", error: "Timed out" })) });
    expect(await actions.checkNow(undefined)).toEqual({ ok: true, message: expect.stringContaining("1 failed") });
    const boom = setup(true, { runTick: vi.fn(async () => Promise.reject(new Error("postgres://user:hunter2@host"))) });
    const result = await boom.actions.checkNow(undefined);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(boom.deps.revalidate).not.toHaveBeenCalled();
  });
});

describe("Clear lease (the stuck-lease rule)", () => {
  it("clears a lease whose time has run out", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.clearLease({ treasuryId: TREASURY_ID })).toEqual({ ok: true, message: "Lease cleared." });
    expect(deps.clearStaleLease).toHaveBeenCalledWith(TREASURY_ID, new Date(NOW));
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });
  it("leaves a lease a live tick holds, a free one, and a treasury with no row", async () => {
    for (const lease of [{ leaseUntil: new Date(NOW + 30_000) }, { leaseUntil: null }, null]) {
      const { deps, actions } = setup(true, { leaseOf: vi.fn(async () => lease) });
      expect(await actions.clearLease({ treasuryId: TREASURY_ID })).toMatchObject({ ok: false });
      expect(deps.clearStaleLease).not.toHaveBeenCalled();
      expect(deps.revalidate).not.toHaveBeenCalled();
    }
  });
  it("says so when the conditional write finds the lease taken again in between", async () => {
    const { deps, actions } = setup(true, { clearStaleLease: vi.fn(async () => false) });
    expect(await actions.clearLease({ treasuryId: TREASURY_ID })).toMatchObject({ ok: false });
    expect(deps.revalidate).not.toHaveBeenCalled();
  });
  it("needs a treasury id", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.clearLease({ treasuryId: "not-a-uuid" })).toMatchObject({ ok: false });
    expect(deps.leaseOf).not.toHaveBeenCalled();
  });
});

describe("Retry (eligibility)", () => {
  it("puts a gave-up post that is linked and recent back to pending", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.retryPost({ alertId: ALERT_ID })).toMatchObject({ ok: true });
    expect(deps.setStatus).toHaveBeenCalledWith(ALERT_ID, "pending");
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });
  const refused: [string, Awaited<ReturnType<AdminActionDeps["retryCandidate"]>>][] = [
    ["failed_1", { status: "failed_1", createdAt: new Date(NOW - 60_000), linked: true }],
    ["failed_2", { status: "failed_2", createdAt: new Date(NOW - 60_000), linked: true }],
    ["posted", { status: "posted", createdAt: new Date(NOW - 60_000), linked: true }],
    ["treasury no longer linked", { status: "failed_3", createdAt: new Date(NOW - 60_000), linked: false }],
    ["older than the posting window", { status: "failed_3", createdAt: new Date(NOW - NEW_WINDOW_MS - 1), linked: true }],
    ["the alert is gone", null],
  ];
  it.each(refused)("refuses %s and changes nothing", async (_name, candidate) => {
    const { deps, actions } = setup(true, { retryCandidate: vi.fn(async () => candidate) });
    expect(await actions.retryPost({ alertId: ALERT_ID })).toMatchObject({ ok: false });
    expect(deps.setStatus).not.toHaveBeenCalled();
    expect(deps.revalidate).not.toHaveBeenCalled();
  });
  it("needs an alert id", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.retryPost({ alertId: "x" })).toMatchObject({ ok: false });
    expect(deps.retryCandidate).not.toHaveBeenCalled();
  });
});

describe("AI model actions", () => {
  it("save: stores the choice for the admin's wallet, drops the cache, records an audit entry, refreshes the page", async () => {
    const { deps, actions } = setup(true);
    const result = await actions.saveAiModel({ role: "agent", provider: "openrouter", model: " deepseek/deepseek-v4.1-flash-1017 " });
    expect(result).toMatchObject({ ok: true });
    expect(deps.saveAiModel).toHaveBeenCalledWith("agent", { providerId: "openrouter", modelId: "deepseek/deepseek-v4.1-flash-1017" }, "maya", new Date(NOW));
    expect(deps.invalidateAiModels).toHaveBeenCalledTimes(1);
    expect(deps.record).toHaveBeenCalledWith({ action: "ai_model_set", wallet: "maya", detail: "agent → openrouter:deepseek/deepseek-v4.1-flash-1017" });
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });

  it("save: refuses a provider that is not set up, and says which variables it needs", async () => {
    const { deps, actions } = setup(true);
    const result = await actions.saveAiModel({ role: "agent", provider: "openai", model: "gpt-6" });
    expect(result).toEqual({ ok: false, error: "openai is not set up: set OPENAI_API_KEY first." });
    expect(deps.saveAiModel).not.toHaveBeenCalled();
    expect(deps.record).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown role", { role: "boss", provider: "proxy", model: "gpt-6" }],
    ["an unknown provider", { role: "agent", provider: "evil", model: "gpt-6" }],
    ["an empty model", { role: "agent", provider: "proxy", model: "  " }],
    ["a model with spaces", { role: "agent", provider: "proxy", model: "gpt 6" }],
    ["a model that is too long", { role: "agent", provider: "proxy", model: "a".repeat(121) }],
    ["a model that is a URL", { role: "agent", provider: "proxy", model: "http://x?y=<script>" }],
  ])("save: refuses %s", async (_name, raw) => {
    const { deps, actions } = setup(true);
    expect(await actions.saveAiModel(raw)).toMatchObject({ ok: false });
    expect(deps.saveAiModel).not.toHaveBeenCalled();
  });

  it("save: a failing write shows fixed words, not the driver's error, and records nothing", async () => {
    const { deps, actions } = setup(true, { saveAiModel: vi.fn(async () => { throw new Error("postgres://user:pw@host"); }) });
    const result = await actions.saveAiModel({ role: "fast", provider: "proxy", model: "gpt-6-luna" });
    expect(result).toEqual({ ok: false, error: "That didn't work. Try again in a moment." });
    expect(deps.record).not.toHaveBeenCalled();
  });

  it("reset: clears the override for the role and records it", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.resetAiModel({ role: "fast" })).toMatchObject({ ok: true });
    expect(deps.resetAiModel).toHaveBeenCalledWith("fast", "maya", new Date(NOW));
    expect(deps.invalidateAiModels).toHaveBeenCalledTimes(1);
    expect(deps.record).toHaveBeenCalledWith({ action: "ai_model_reset", wallet: "maya", detail: "fast" });
  });

  it("reset: needs a known role", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.resetAiModel({ role: "x" })).toMatchObject({ ok: false });
    expect(deps.resetAiModel).not.toHaveBeenCalled();
  });

  it("test: shows ok and the latency, and changes nothing", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.testAiModel({ provider: "proxy", model: "gpt-6" })).toEqual({ ok: true, message: "OK: proxy:gpt-6 answered in 812 ms." });
    expect(deps.testAiModel).toHaveBeenCalledWith({ providerId: "proxy", modelId: "gpt-6" });
    for (const effect of [deps.saveAiModel, deps.resetAiModel, deps.invalidateAiModels, deps.record, deps.revalidate]) expect(effect).not.toHaveBeenCalled();
  });

  it("test: shows the error a typo'd model id gives", async () => {
    const { actions } = setup(true, { testAiModel: vi.fn(async (): Promise<ModelTestOutcome> => ({ ok: false, error: "proxy:gpt-7: HTTP 404 model_not_found" })) });
    expect(await actions.testAiModel({ provider: "proxy", model: "gpt-7" })).toEqual({ ok: false, error: "proxy:gpt-7: HTTP 404 model_not_found" });
  });

  it("test: refuses a provider that is not set up without calling it", async () => {
    const { deps, actions } = setup(true);
    expect(await actions.testAiModel({ provider: "anthropic", model: "claude-x" })).toMatchObject({ ok: false });
    expect(deps.testAiModel).not.toHaveBeenCalled();
  });
});
