import { readFileSync } from "node:fs";

import type { FetchLike } from "@/features/treasury/data/solana/solana-rpc";

export const TEST_RPC_URL = "https://rpc.test/?api-key=SECRET-RPC-KEY";

type Recorded = { response?: unknown; responses?: Record<string, unknown> };

/** A recorded file from test/fixtures/solana (real responses, 2026-12-04). */
export function solanaFixture(name: string): Recorded {
  const url = new URL(`../../../../fixtures/solana/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Recorded;
}

export type RpcCall = { method: string; params: unknown[] };

/** Route key: method and first param, plus the program id of a getTokenAccountsByOwner call. */
function routeKey(method: string, params: unknown[]): string {
  const filter = params[1] as { programId?: string } | undefined;
  return `${method} ${String(params[0])}${filter?.programId ? ` ${filter.programId}` : ""}`;
}

/**
 * A fetch that answers JSON-RPC calls from recorded fixtures, keyed by
 * method and first param (address or signature), and the program id for
 * token accounts. Unknown calls answer HTTP
 * 500, so a test never reaches the network and a missing fixture shows.
 */
export function fakeRpc(files: string[]): { fetch: FetchLike; calls: RpcCall[] } {
  const routes = new Map<string, unknown>();
  for (const name of files) {
    const recorded = solanaFixture(name) as Recorded & { method: string; params: unknown[] };
    if (recorded.responses) {
      for (const [signature, body] of Object.entries(recorded.responses)) routes.set(`${recorded.method} ${signature}`, body);
    } else {
      routes.set(routeKey(recorded.method, recorded.params), recorded.response);
    }
  }
  const calls: RpcCall[] = [];
  const fetch: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(String(init.body)) as RpcCall;
    calls.push({ method, params });
    const body = routes.get(routeKey(method, params));
    if (body === undefined) return new Response("no fixture", { status: 500 });
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetch, calls };
}
