import { describe, expect, it } from "vitest";

import { SolanaRpcError, SolanaRpcRateLimitError } from "@/features/treasury/data/solana/errors";
import { ACCOUNT_DATA_SLICE, createSolanaRpc, type FetchLike } from "@/features/treasury/data/solana/solana-rpc";

import { TEST_RPC_URL, fakeRpc, solanaFixture } from "./fake-rpc";

const PYTH_VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const noSleep = async () => {};

function answering(...responses: Array<() => Response>): FetchLike {
  let i = 0;
  return async () => responses[Math.min(i++, responses.length - 1)]();
}

describe("createSolanaRpc", () => {
  it("posts JSON-RPC getAccountInfo with base64 and a data slice", async () => {
    const fake = fakeRpc(["account-pyth-vault"]);
    const rpc = createSolanaRpc({ url: TEST_RPC_URL, fetch: fake.fetch });
    const account = await rpc.getAccountInfo(PYTH_VAULT);

    expect(fake.calls[0]).toEqual({
      method: "getAccountInfo",
      params: [PYTH_VAULT, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: ACCOUNT_DATA_SLICE } }],
    });
    expect(account).toMatchObject({ owner: "11111111111111111111111111111111", executable: false, space: 0 });
  });

  it("returns null for an account that does not exist", async () => {
    const rpc = createSolanaRpc({ url: TEST_RPC_URL, fetch: fakeRpc(["account-missing"]).fetch });
    expect(await rpc.getAccountInfo("HAioGt6j4sKiwTgqd2ygpiiyRLaPGuNHAFMLBREBkVwh")).toBeNull();
  });

  it("flattens a recorded transaction: static + lookup keys, signers, inner instructions", async () => {
    const recorded = solanaFixture("transactions-raydium-upgrade-vault").responses!;
    const signature = Object.keys(recorded)[0];
    const rpc = createSolanaRpc({ url: TEST_RPC_URL, fetch: fakeRpc(["transactions-raydium-upgrade-vault"]).fetch });
    const tx = await rpc.getTransaction(signature);

    expect(tx?.signers.length).toBeGreaterThan(0);
    expect(tx?.instructions.some((ix) => ix.programId === "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf")).toBe(true);
  });

  it("retries a 429 and then succeeds", async () => {
    const body = solanaFixture("account-pyth-vault").response;
    const rpc = createSolanaRpc({
      url: TEST_RPC_URL,
      sleep: noSleep,
      fetch: answering(
        () => new Response("", { status: 429 }),
        () => new Response(JSON.stringify(body), { status: 200 }),
      ),
    });
    expect(await rpc.getAccountInfo(PYTH_VAULT)).not.toBeNull();
  });

  it("gives up on a JSON-RPC 429 after the retries", async () => {
    const limited = () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 429, message: "Too many requests" } }));
    const rpc = createSolanaRpc({ url: TEST_RPC_URL, sleep: noSleep, rateLimitRetries: 1, fetch: answering(limited) });
    await expect(rpc.getAccountInfo(PYTH_VAULT)).rejects.toBeInstanceOf(SolanaRpcRateLimitError);
  });

  it("passes the caller's signal to fetch, and an aborted one sends nothing", async () => {
    const signals: Array<AbortSignal | null | undefined> = [];
    const body = solanaFixture("account-pyth-vault").response;
    const fetch: FetchLike = async (_url, init) => {
      signals.push(init.signal);
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const rpc = createSolanaRpc({ url: TEST_RPC_URL, fetch });
    const controller = new AbortController();
    await rpc.getAccountInfo(PYTH_VAULT, controller.signal);
    expect(signals).toEqual([controller.signal]);

    controller.abort();
    const error = await rpc.getAccountInfo(PYTH_VAULT, controller.signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SolanaRpcError);
    expect(signals).toHaveLength(1);
  });

  it("never puts the RPC URL (it can carry a key) into errors", async () => {
    const failures: FetchLike[] = [
      async () => {
        throw new Error(`connect failed to ${TEST_RPC_URL}`);
      },
      answering(() => new Response("", { status: 503 })),
      answering(() => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: TEST_RPC_URL } }))),
      answering(() => new Response("not json")),
    ];
    for (const fetch of failures) {
      const error = await createSolanaRpc({ url: TEST_RPC_URL, fetch }).getAccountInfo(PYTH_VAULT).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SolanaRpcError);
      expect(String((error as Error).message)).not.toContain("SECRET-RPC-KEY");
      expect(String((error as Error).message)).not.toContain("rpc.test");
    }
  });
});
