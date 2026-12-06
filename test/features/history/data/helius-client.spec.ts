import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { HELIUS_MAINNET_URL, createHeliusClient, type FetchLike } from "@/features/history/data/helius-client";
import { MAX_CURSOR_LENGTH } from "@/features/history/data/dto/transfers";
import { HeliusError, HeliusHttpError, HeliusRpcError, HeliusShapeError } from "@/features/history/data/errors";

const KEY = "test-key-SECRET-123";
const VAULT = "3AKLyQqJy2vtwPD1gbCXB7bCGxhyYf6k7nCRKPwS3idi";
const SIG = "4CFt5C6ipBvizb8LFkZ46efGCHwJmd6AzKZFtuj4Utjy11QJ7oDvs36KisjojueoHyyNsZ2c1NmLvfzxv26ExBBM";
const SIG2 = "5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7";

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../fixtures/helius/${name}.json`, import.meta.url), "utf8"));
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init });

function clientAnswering(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return respond();
  };
  return { client: createHeliusClient({ apiKey: KEY, fetch }), calls };
}

describe("getTransfers", () => {
  it("posts getTransfersByAddress with the address, limit and newest-first order, the key in the URL and not the body", async () => {
    const { client, calls } = clientAnswering(() => json(fixture("transfers-vault-mainnet")));
    await client.getTransfers(VAULT, { limit: 25 });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${HELIUS_MAINNET_URL}/?api-key=${KEY}`);
    expect(calls[0].init.method).toBe("POST");
    const sent = JSON.parse(calls[0].init.body as string);
    expect(sent).toMatchObject({ jsonrpc: "2.0", method: "getTransfersByAddress", params: [VAULT, { limit: 25, sortOrder: "desc" }] });
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });

  it("sends the cursor as paginationToken and returns the next one untouched", async () => {
    const { client, calls } = clientAnswering(() => json({ jsonrpc: "2.0", id: "1", result: { data: [], paginationToken: "315073428:35:1:0:0:splTransfer" } }));
    const page = await client.getTransfers(VAULT, { limit: 25, cursor: "474461502:247:2:12:0:systemTransfer" });

    expect(JSON.parse(calls[0].init.body as string).params[1].paginationToken).toBe("474461502:247:2:12:0:systemTransfer");
    expect(page.nextCursor).toBe("315073428:35:1:0:0:splTransfer");
  });

  it("maps the recorded response (2026-12-06): native SOL included, the last page has no cursor", async () => {
    const { client } = clientAnswering(() => json(fixture("transfers-vault-mainnet")));
    const page = await client.getTransfers(VAULT, { limit: 25 });

    expect(page.nextCursor).toBeNull();
    expect(page.legs).toHaveLength(3);
    expect(page.legs[0]).toEqual({
      signature: "4CFt5C6ipBvizb8LFkZ46efGCHwJmd6AzKZFtuj4Utjy11QJ7oDvs36KisjojueoHyyNsZ2c1NmLvfzxv26ExBBM",
      blockTime: 1796391500,
      from: "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F",
      to: VAULT,
      mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      rawAmount: "500000",
      decimals: 6,
    });
    expect(page.legs[2]).toMatchObject({ mint: "So11111111111111111111111111111111111111111", rawAmount: "30000000", decimals: 9 });
  });

  it("leaves out rows that are not money moving (ownership changes) or that lack an amount or a time", async () => {
    const row = { signature: SIG, blockTime: 1, type: "transfer", fromUserAccount: "a", toUserAccount: "b", mint: "m", amount: "5", decimals: 0 };
    const { client } = clientAnswering(() =>
      json({ result: { data: [row, { ...row, type: "changeOwner" }, { ...row, blockTime: null }, { ...row, amount: undefined }], paginationToken: null } }),
    );
    expect((await client.getTransfers(VAULT, { limit: 25 })).legs).toHaveLength(1);
  });

  it("names the page's last row's signature before rows are left out, so a held transaction isn't ended by a row that isn't money", async () => {
    const row = { signature: SIG, blockTime: 1, type: "transfer", fromUserAccount: "a", toUserAccount: "b", mint: "m", amount: "5", decimals: 0 };
    const { client } = clientAnswering(() => json({ result: { data: [row, { ...row, signature: SIG2, type: "changeOwner" }], paginationToken: "next" } }));
    const page = await client.getTransfers(VAULT, { limit: 25 });

    expect(page.legs.map((l) => l.signature)).toEqual([SIG]);
    expect(page.lastSignature).toBe(SIG2);
  });

  it("names no last signature for a page with no rows", async () => {
    const { client } = clientAnswering(() => json({ result: { data: [], paginationToken: "next" } }));
    expect((await client.getTransfers(VAULT, { limit: 25 })).lastSignature).toBeNull();
  });

  it("refuses a limit Helius would refuse", async () => {
    const { client } = clientAnswering(() => json({}));
    await expect(client.getTransfers(VAULT, { limit: 0 })).rejects.toThrow(RangeError);
    await expect(client.getTransfers(VAULT, { limit: 101 })).rejects.toThrow(RangeError);
  });
});

describe("failures", () => {
  it("treats the HTTP 200 JSON-RPC error of the devnet host (recorded 2026-12-06) as a failure", async () => {
    const { client } = clientAnswering(() => json(fixture("transfers-devnet-method-not-found")));
    const error = await client.getTransfers(VAULT, { limit: 5 }).catch((e) => e);
    expect(error).toBeInstanceOf(HeliusRpcError);
    expect(error.code).toBe(-32601);
  });

  it("throws on an HTTP error status", async () => {
    const { client } = clientAnswering(() => new Response("nope", { status: 401 }));
    await expect(client.getTransfers(VAULT, { limit: 5 })).rejects.toBeInstanceOf(HeliusHttpError);
  });

  it("throws a shape error, with paths and codes only, for a body that is not what Helius documents", async () => {
    const { client } = clientAnswering(() => json({ result: { data: "oops" } }));
    const error = await client.getTransfers(VAULT, { limit: 5 }).catch((e) => e);
    expect(error).toBeInstanceOf(HeliusShapeError);
    expect(error.message).not.toContain("oops");
  });

  it("refuses a signature that is not base58 of the right length, since it becomes an Explorer link", async () => {
    const row = { type: "transfer", blockTime: 1, fromUserAccount: "a", toUserAccount: "b", mint: "m", amount: "5", decimals: 0 };
    for (const signature of ["sig1", "../../evil", `${SIG.slice(0, 80)}0OIl+/`, `${SIG}${SIG}`, ""]) {
      const { client } = clientAnswering(() => json({ result: { data: [{ ...row, signature }], paginationToken: null } }));
      await expect(client.getTransfers(VAULT, { limit: 5 }), signature).rejects.toBeInstanceOf(HeliusShapeError);
    }
  });

  it("refuses a pagination token longer than the Load older action accepts, or an empty one", async () => {
    for (const token of ["x".repeat(MAX_CURSOR_LENGTH + 1), ""]) {
      const { client } = clientAnswering(() => json({ result: { data: [], paginationToken: token } }));
      await expect(client.getTransfers(VAULT, { limit: 5 })).rejects.toBeInstanceOf(HeliusShapeError);
    }
    const { client } = clientAnswering(() => json({ result: { data: [], paginationToken: "x".repeat(MAX_CURSOR_LENGTH) } }));
    expect((await client.getTransfers(VAULT, { limit: 5 })).nextCursor).toHaveLength(MAX_CURSOR_LENGTH);
  });

  it("throws a shape error for a body that is not JSON", async () => {
    const { client } = clientAnswering(() => new Response("<html>", { status: 200 }));
    await expect(client.getTransfers(VAULT, { limit: 5 })).rejects.toBeInstanceOf(HeliusShapeError);
  });

  it("never puts the key, the URL or the raw fetch error in an error", async () => {
    const { client } = clientAnswering(() => {
      throw new Error(`connect ECONNREFUSED ${HELIUS_MAINNET_URL}/?api-key=${KEY}`);
    });
    const error = await client.getTransfers(VAULT, { limit: 5 }).catch((e) => e);
    expect(error).toBeInstanceOf(HeliusError);
    expect(JSON.stringify([error.message, error.stack])).not.toContain(KEY);
    expect(error.message).not.toContain("http");
  });
});
