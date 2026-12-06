import "server-only";

export const HELIUS_API_KEY_VAR = "HELIUS_API_KEY";

type Env = Record<string, string | undefined>;

/** Reads the Helius key. Call at use time (not import time) so dotenv can load first. The key is server-only: it is never sent to the browser. */
export function readHeliusKey(env: Env = process.env): string {
  const key = env[HELIUS_API_KEY_VAR]?.trim();
  if (!key) throw new Error(`${HELIUS_API_KEY_VAR} is not set`);
  return key;
}
