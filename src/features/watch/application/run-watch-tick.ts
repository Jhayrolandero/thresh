import { describeFailure } from "@/features/treasury/application/failure-message";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { emptyResult, type TickContext, type TreasuryResult } from "./process-treasury";

/** How many treasuries are read at once: CoinGecko and the RPC rate limit, so a few, not all. */
export const TICK_CONCURRENCY = 3;
/** One treasury gets this long (reading it, drafting a vote that waits for the chain, posting). */
export const TREASURY_TIMEOUT_MS = 90_000;
/** A treasury's lease outlasts its time limit by this much, so a live tick never loses it; a tick that died frees it when this runs out. */
export const TREASURY_LEASE_MS = TREASURY_TIMEOUT_MS + 30_000;

export class TreasuryTimeoutError extends Error {
  constructor(ms: number) {
    super(`timed out after ${Math.round(ms / 1000)}s`);
    this.name = "TreasuryTimeoutError";
  }
}

/** Opt-in: tick only the watched treasury at this address (on this network, when given). */
export type TickFilter = { address: string; network?: SolanaNetwork };

export type TickDeps = {
  treasuries(): Promise<WatchedTreasury[]>;
  /** Absent: every watched treasury (the default). */
  only?: TickFilter;
  process(treasury: WatchedTreasury, ctx: TickContext): Promise<TreasuryResult>;
  /** Keeps what went wrong with a treasury where the app can show it. May throw: the tick goes on. */
  recordError(treasury: WatchedTreasury, message: string): Promise<void>;
  /** Unix milliseconds. */
  now(): number;
  concurrency?: number;
  timeoutMs?: number;
  /** Called as each treasury finishes (the runner logs one line per treasury). */
  onResult?: (result: TreasuryResult) => void;
};

export type TickSummary = {
  startedAt: number;
  durationMs: number;
  treasuries: TreasuryResult[];
};

/** A failure in words that are safe to store and show: fixed wording, never the error's own text. */
export function failureLine(error: unknown): string {
  if (error instanceof TreasuryTimeoutError) return `Took too long (${error.message}).`;
  const name = error instanceof Error ? error.name : "Error";
  return `${describeFailure(error)} (${name})`;
}

/** The treasuries a tick reads: all of them, or only those the filter names. */
export function selectTreasuries(treasuries: WatchedTreasury[], only: TickFilter | undefined): WatchedTreasury[] {
  if (!only) return treasuries;
  return treasuries.filter((t) => t.address === only.address && (only.network === undefined || t.network === only.network));
}

/**
 * The watch loop's one tick: every watched treasury (or only the one an opt-in filter names), a few at a time, each
 * with its own time limit. One treasury failing (or hanging) never stops the
 * others; its failure is recorded and the tick goes on.
 */
export async function runWatchTick(deps: TickDeps): Promise<TickSummary> {
  const startedAt = deps.now();
  const treasuries = selectTreasuries(await deps.treasuries(), deps.only);
  const results = new Array<TreasuryResult>(treasuries.length);
  let nextIndex = 0;

  const worker = async () => {
    for (let i = nextIndex++; i < treasuries.length; i = nextIndex++) {
      results[i] = await runOne(deps, treasuries[i]);
      deps.onResult?.(results[i]);
    }
  };
  const workers = Math.max(1, Math.min(deps.concurrency ?? TICK_CONCURRENCY, treasuries.length));
  await Promise.all(Array.from({ length: workers }, worker));

  return { startedAt, durationMs: deps.now() - startedAt, treasuries: results };
}

async function runOne(deps: TickDeps, treasury: WatchedTreasury): Promise<TreasuryResult> {
  const timeoutMs = deps.timeoutMs ?? TREASURY_TIMEOUT_MS;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ctx: TickContext = {
    assertLive() {
      if (expired) throw new TreasuryTimeoutError(timeoutMs);
    },
  };
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new TreasuryTimeoutError(timeoutMs));
    }, timeoutMs);
  });
  try {
    return await Promise.race([deps.process(treasury, ctx), timeout]);
  } catch (error) {
    const message = failureLine(error);
    await deps.recordError(treasury, message).catch(() => undefined);
    return { ...emptyResult(treasury), status: error instanceof TreasuryTimeoutError ? "timeout" : "error", error: message };
  } finally {
    clearTimeout(timer);
  }
}
