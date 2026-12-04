import { readFileSync } from "node:fs";

import type { FetchLike } from "@/features/treasury/data/coingecko/coingecko-client";

export const TEST_KEY = "test-key-SECRET-123";

export function fixture(name: string): unknown {
  const url = new URL(`../../../../fixtures/coingecko/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

export type Call = { url: URL; headers: Record<string, string> };

/** A fetch that answers every request with one canned response and records the calls. */
export function fakeFetch(respond: (url: URL) => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, headers: init.headers as Record<string, string> });
    return respond(parsed);
  };
  return { fetch, calls };
}

export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, ...init });
}
