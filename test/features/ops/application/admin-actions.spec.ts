import { describe, expect, it, vi } from "vitest";

import { createAdminActions, type AdminActionDeps } from "@/features/ops/application/admin-actions";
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
    ...over,
  };
  return { deps, actions: createAdminActions(deps) };
}

const effects = (deps: ReturnType<typeof setup>["deps"]) => [deps.runTick, deps.leaseOf, deps.clearStaleLease, deps.retryCandidate, deps.setStatus, deps.revalidate];

describe("every admin action refuses a non-admin", () => {
  const calls: [string, (a: ReturnType<typeof setup>["actions"]) => Promise<unknown>][] = [
    ["checkNow (all)", (a) => a.checkNow(undefined)],
    ["checkNow (one treasury)", (a) => a.checkNow({ address: VAULT, network: "devnet" })],
    ["clearLease", (a) => a.clearLease({ treasuryId: TREASURY_ID })],
    ["retryPost", (a) => a.retryPost({ alertId: ALERT_ID })],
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
