import "server-only";

export const COIN_GECKO_KEY_VAR = "COIN_GECKO_KEY";

type Env = Record<string, string | undefined>;

/** Reads the CoinGecko Pro key. Call at use time (not import time) so dotenv can load first. */
export function readCoinGeckoKey(env: Env = process.env): string {
  const key = env[COIN_GECKO_KEY_VAR]?.trim();
  if (!key) throw new Error(`${COIN_GECKO_KEY_VAR} is not set`);
  return key;
}
