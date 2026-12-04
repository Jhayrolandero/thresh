import { describe, expect, it, vi } from "vitest";

import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";
import { emptyResult } from "@/features/watch/application/process-treasury";
import { runWatchTick, selectTreasuries, type TickDeps } from "@/features/watch/application/run-watch-tick";

const treasury = (id: string): WatchedTreasury => ({ id, address: `ADDR${id}`, network: "mainnet", kind: "wallet", multisigAddress: null, label: null, createdAt: new Date(0) });

function deps(list: WatchedTreasury[], process: TickDeps["process"], over: Partial<TickDeps> = {}): TickDeps {
  return { treasuries: async () => list, process, recordError: vi.fn(async () => undefined), now: Date.now, ...over };
}

describe("runWatchTick", () => {
  it("processes every watched treasury and sums them up", async () => {
    const summary = await runWatchTick(deps([treasury("1"), treasury("2")], async (t) => ({ ...emptyResult(t), alerts: 2 })));
    expect(summary.treasuries.map((t) => [t.treasuryId, t.status, t.alerts])).toEqual([["1", "ok", 2], ["2", "ok", 2]]);
  });

  it("goes on when one treasury throws, and records why in words with no secrets", async () => {
    const recordError = vi.fn(async () => undefined);
    const summary = await runWatchTick(
      deps(
        [treasury("1"), treasury("2"), treasury("3")],
        async (t) => {
          if (t.id === "2") throw new Error("postgres://user:secret@host/db refused");
          return { ...emptyResult(t), alerts: 1 };
        },
        { recordError },
      ),
    );
    expect(summary.treasuries.map((t) => t.status)).toEqual(["ok", "error", "ok"]);
    const failed = summary.treasuries[1];
    expect(failed.error).toBe("This could not be loaded. (Error)");
    expect(JSON.stringify(summary)).not.toContain("secret");
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ id: "2" }), "This could not be loaded. (Error)");
  });

  it("goes on when recording the error fails too", async () => {
    const summary = await runWatchTick(
      deps([treasury("1"), treasury("2")], async (t) => {
        if (t.id === "1") throw new Error("x");
        return emptyResult(t);
      }, { recordError: async () => { throw new Error("db down"); } }),
    );
    expect(summary.treasuries.map((t) => t.status)).toEqual(["error", "ok"]);
  });

  it("gives each treasury its own time limit: a hung one times out, the others finish, and the hung one can't act late", async () => {
    let lateEffect = false;
    const summary = await runWatchTick(
      deps(
        [treasury("hung"), treasury("fine")],
        async (t, ctx) => {
          if (t.id === "hung") {
            await new Promise((r) => setTimeout(r, 120));
            ctx.assertLive();
            lateEffect = true;
          }
          return emptyResult(t);
        },
        { timeoutMs: 40 },
      ),
    );
    expect(summary.treasuries.map((t) => t.status)).toEqual(["timeout", "ok"]);
    expect(summary.treasuries[0].error).toMatch(/Took too long/);
    await new Promise((r) => setTimeout(r, 150));
    expect(lateEffect).toBe(false);
  });

  it("reads at most `concurrency` treasuries at once", async () => {
    let running = 0;
    let peak = 0;
    const list = Array.from({ length: 8 }, (_, i) => treasury(String(i)));
    const summary = await runWatchTick(
      deps(list, async (t) => {
        peak = Math.max(peak, ++running);
        await new Promise((r) => setTimeout(r, 10));
        running -= 1;
        return emptyResult(t);
      }, { concurrency: 3 }),
    );
    expect(peak).toBe(3);
    expect(summary.treasuries).toHaveLength(8);
  });

  it("reports each treasury as it finishes, and handles none", async () => {
    const seen: string[] = [];
    await runWatchTick(deps([treasury("1")], async (t) => emptyResult(t), { onResult: (r) => void seen.push(r.treasuryId) }));
    expect(seen).toEqual(["1"]);
    expect((await runWatchTick(deps([], async (t) => emptyResult(t)))).treasuries).toEqual([]);
  });
});

describe("runWatchTick: the opt-in filter", () => {
  const devnet = (id: string): WatchedTreasury => ({ ...treasury(id), network: "devnet" });

  it("with no filter, every watched treasury is read (the default)", async () => {
    const seen: string[] = [];
    await runWatchTick(deps([treasury("1"), devnet("2")], async (t) => (seen.push(t.id), emptyResult(t))));
    expect(seen.sort()).toEqual(["1", "2"]);
  });

  it("with a filter, only the named treasury is read: the others are not processed at all", async () => {
    const process = vi.fn(async (t: WatchedTreasury) => emptyResult(t));
    const summary = await runWatchTick(deps([treasury("1"), devnet("1"), treasury("2")], process, { only: { address: "ADDR1", network: "devnet" } }));
    expect(process).toHaveBeenCalledTimes(1);
    expect(process.mock.calls[0][0]).toMatchObject({ id: "1", network: "devnet" });
    expect(summary.treasuries).toHaveLength(1);
  });

  it("selects by address on every network when no network is given, and nothing when nothing matches", () => {
    const list = [treasury("1"), devnet("1"), treasury("2")];
    expect(selectTreasuries(list, { address: "ADDR1" }).map((t) => t.network)).toEqual(["mainnet", "devnet"]);
    expect(selectTreasuries(list, { address: "ADDR9" })).toEqual([]);
    expect(selectTreasuries(list, undefined)).toBe(list);
  });
});
