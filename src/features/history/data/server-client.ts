import { createHeliusClient, type HeliusClient } from "./helius-client";
import { readHeliusKey } from "./helius-env";

type Env = Record<string, string | undefined>;

/** The real client: key from HELIUS_API_KEY, the platform fetch. Server-only via helius-env. */
export function createServerHeliusClient(env: Env = process.env): HeliusClient {
  return createHeliusClient({ apiKey: readHeliusKey(env), fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }) });
}
