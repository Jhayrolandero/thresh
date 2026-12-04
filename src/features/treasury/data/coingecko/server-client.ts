import { readCoinGeckoKey } from "./coingecko-env";
import { createCoinGeckoClient, type CoinGeckoClient } from "./coingecko-client";

type Env = Record<string, string | undefined>;

/** The real client: key from COIN_GECKO_KEY, the platform fetch. Server-only via coingecko-env. */
export function createServerCoinGeckoClient(env: Env = process.env): CoinGeckoClient {
  return createCoinGeckoClient({ apiKey: readCoinGeckoKey(env), fetch: (url, init) => fetch(url, init) });
}
