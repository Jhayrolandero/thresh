import type { HoldingsSummary } from "../domain/holding";
import type { PublicTreasury } from "../domain/public-treasuries";

/** How long a live reading is reused: the home page must not spend a CoinGecko call per visitor. */
export const PUBLIC_PRICES_TTL_MS = 5 * 60_000;

export type PublicTreasuryReading = {
  address: string;
  /** Absent when CoinGecko did not answer: the card shows no numbers. */
  holdingCount?: number;
  totalValueUsd?: number;
};

export type PublicTreasuryPrices = {
  /** Epoch ms of the oldest reading shown; null when there is none. */
  asOf: number | null;
  treasuries: PublicTreasuryReading[];
};

/** What the page gets: the readings, with the fetch time as ISO (null when CoinGecko gave nothing). */
export type PublicTreasuriesResponse = Omit<PublicTreasuryPrices, "asOf"> & { asOf: string | null };

export type PublicTreasuryPricesDeps = {
  treasuries: readonly PublicTreasury[];
  getHoldings: (address: string, signal: AbortSignal) => Promise<HoldingsSummary>;
  now?: () => number;
  ttlMs?: number;
};

type Reading = { summary: HoldingsSummary; fetchedAt: number };

/**
 * Live numbers for the public-treasury cards, cached in memory per address.
 * Each reading keeps the time it was fetched, so "Prices as of" is that time,
 * not the time of the request. A failed call is not cached (the next visit
 * tries again) and never breaks the others; concurrent visits share one call.
 */
export function createPublicTreasuryPrices({ treasuries, getHoldings, now = Date.now, ttlMs = PUBLIC_PRICES_TTL_MS }: PublicTreasuryPricesDeps) {
  const cache = new Map<string, Reading>();
  const inFlight = new Map<string, Promise<Reading | null>>();

  function read(address: string): Promise<Reading | null> {
    const cached = cache.get(address);
    if (cached && now() - cached.fetchedAt < ttlMs) return Promise.resolve(cached);
    const running = inFlight.get(address);
    if (running) return running;

    // A sync throw (e.g. no API key) counts as a failed call, like a rejection.
    const call = Promise.resolve()
      .then(() => getHoldings(address, new AbortController().signal))
      .then(
      (summary): Reading => {
        const reading = { summary, fetchedAt: now() };
        cache.set(address, reading);
        return reading;
      },
      () => null,
    );
    inFlight.set(address, call);
    void call.finally(() => inFlight.delete(address));
    return call;
  }

  return async function readAll(): Promise<PublicTreasuryPrices> {
    const readings = await Promise.all(treasuries.map(({ address }) => read(address)));
    const live = readings.flatMap((r) => (r ? [r.fetchedAt] : []));
    return {
      asOf: live.length > 0 ? Math.min(...live) : null,
      treasuries: treasuries.map(({ address }, i) => {
        const reading = readings[i];
        return reading ? { address, holdingCount: reading.summary.holdingCount, totalValueUsd: reading.summary.totalValueUsd } : { address };
      }),
    };
  };
}
