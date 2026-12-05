import { describe, expect, it } from "vitest";

import { SolanaRpcRateLimitError } from "@/features/treasury/data/solana/errors";
import { MEMBER_SLOTS, findMemberSquads, memberKeyOffsets } from "@/features/treasury/data/solana/member-squads";
import { readSquadMembers } from "@/features/treasury/data/solana/squad-members";
import { ACCOUNT_DATA_SLICE, createSolanaRpc, type FetchLike, type RpcMemcmpFilter, type RpcProgramAccount } from "@/features/treasury/data/solana/solana-rpc";
import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisigState } from "@/features/treasury/data/solana/squads";
import { decodeBase58 } from "@/features/treasury/domain/base58";

import { solanaFixture } from "./fake-rpc";

const PYTH_MULTISIG = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";

/** The recorded Pyth ops multisig account (mainnet, 2026-12-04): real Squads v4 bytes. */
function pythAccount(): Uint8Array {
  const recorded = solanaFixture("account-pyth-multisig") as { response: { result: { value: { data: [string, string] } } } };
  return new Uint8Array(Buffer.from(recorded.response.result.value.data[0], "base64"));
}

const matches = (data: Uint8Array, filters: RpcMemcmpFilter[]) =>
  filters.every(({ memcmp }) => decodeBase58(memcmp.bytes)!.every((b, i) => data[memcmp.offset + i] === b));

/** getProgramAccounts that applies every memcmp filter like the RPC does, and full reads of the accounts it holds (all Squads-owned). */
function programAccounts(accounts: RpcProgramAccount[], hooks: { before?: (offset: number) => void; fullRead?: (address: string) => void } = {}) {
  const offsets: number[] = [];
  const rpc = {
    getProgramAccounts: async (programId: string, filters: RpcMemcmpFilter[]) => {
      expect(programId).toBe(SQUADS_V4_PROGRAM_ID);
      const offset = filters[filters.length - 1].memcmp.offset;
      offsets.push(offset);
      hooks.before?.(offset);
      return accounts.filter((a) => matches(a.data, filters));
    },
    getFullAccountInfo: async (address: string) => {
      hooks.fullRead?.(address);
      const account = accounts.find((a) => a.pubkey === address);
      return account ? { owner: SQUADS_V4_PROGRAM_ID, executable: false, lamports: 1, space: account.data.length, data: account.data } : null;
    },
  };
  return { rpc, offsets };
}

const noSleep = { sleep: async () => {} };

describe("findMemberSquads", () => {
  const data = pythAccount();
  const state = decodeSquadsMultisigState(data)!;
  const member = state.members[1];

  it("searches every member slot under both layouts, first slots first", () => {
    const offsets = memberKeyOffsets();
    expect(offsets).toHaveLength(MEMBER_SLOTS * 2);
    expect(offsets.slice(0, 4)).toEqual([100, 132, 133, 165]);
  });

  it("finds a Squad by its member, confirmed by decoding, with the member's permissions", async () => {
    const { rpc } = programAccounts([{ pubkey: PYTH_MULTISIG, data }]);
    const found = await findMemberSquads(rpc, "mainnet", member.key, noSleep);
    expect(found).toEqual({
      complete: true,
      squads: [
        {
          multisig: PYTH_MULTISIG,
          network: "mainnet",
          threshold: state.threshold,
          voterCount: state.members.filter((m) => m.permissions & 2).length,
          memberCount: state.members.length,
          permissions: member.permissions,
        },
      ],
    });
  });

  it("drops a raw byte match that does not decode to that member", async () => {
    const decoy = new Uint8Array(400);
    decoy.set(data.subarray(0, 8)); // a Multisig discriminator, so only the decoding can reject it
    decoy.set(decodeBase58(member.key)!, 132);
    const { rpc } = programAccounts([{ pubkey: "Decoy11111111111111111111111111111111111111", data: decoy }]);
    expect(await findMemberSquads(rpc, "mainnet", member.key, noSleep)).toEqual({ complete: true, squads: [] });
  });

  it("waits out rate limits and still finishes complete", async () => {
    const limited = new Set<number>();
    const waits: number[] = [];
    const { rpc } = programAccounts([{ pubkey: PYTH_MULTISIG, data }], {
      before: (offset) => {
        if (!limited.has(offset)) {
          limited.add(offset);
          throw new SolanaRpcRateLimitError("getProgramAccounts");
        }
      },
    });
    const found = await findMemberSquads(rpc, "mainnet", member.key, { sleep: async (ms) => void waits.push(ms), rateLimitWaitMs: 4000 });
    expect(found.complete).toBe(true);
    expect(found.squads).toHaveLength(1);
    expect(waits).toHaveLength(MEMBER_SLOTS * 2);
    expect(new Set(waits)).toEqual(new Set([4000]));
  });

  it("a slot that keeps failing marks the search incomplete, keeping what the others found", async () => {
    const { rpc, offsets } = programAccounts([{ pubkey: PYTH_MULTISIG, data }], {
      before: (offset) => {
        if (offset === 165) throw new Error("socket hang up");
      },
    });
    const found = await findMemberSquads(rpc, "mainnet", member.key, { ...noSleep, retries: 2 });
    expect(found.complete).toBe(false);
    expect(found.squads.map((s) => s.multisig)).toEqual([PYTH_MULTISIG]);
    expect(offsets.filter((o) => o === 165)).toHaveLength(3);
  });

  it("stops when the caller aborts: incomplete, never a confident empty list", async () => {
    const controller = new AbortController();
    controller.abort();
    const { rpc } = programAccounts([{ pubkey: PYTH_MULTISIG, data }]);
    expect(await findMemberSquads(rpc, "mainnet", member.key, { ...noSleep, signal: controller.signal })).toEqual({ complete: false, squads: [] });
  });

  it("a hit that can't be read whole makes the search incomplete", async () => {
    const { rpc } = programAccounts([{ pubkey: PYTH_MULTISIG, data }], {
      fullRead: () => {
        throw new Error("socket hang up");
      },
    });
    expect(await findMemberSquads(rpc, "mainnet", member.key, { ...noSleep, retries: 1 })).toEqual({ complete: false, squads: [] });
  });
});

/**
 * A real Squads account with a long member list (70 members: over 2,048 bytes), served by a fake RPC
 * endpoint that honours dataSlice like the real one, through the real client (createSolanaRpc).
 */
describe("findMemberSquads on a Squad bigger than the data slice", () => {
  const base = pythAccount();
  const membersAt = base[94] === 0 ? 96 : 128;
  const member = decodeSquadsMultisigState(base)!.members[0];
  const MEMBERS = 70;
  const big = new Uint8Array(membersAt + 4 + 33 * MEMBERS + 8);
  big.set(base.subarray(0, membersAt));
  new DataView(big.buffer).setUint32(membersAt, MEMBERS, true);
  for (let i = 0; i < MEMBERS; i++) {
    const at = membersAt + 4 + 33 * i;
    if (i === 3) big.set(decodeBase58(member.key)!, at);
    else big.fill(i + 1, at, at + 32);
    big[at + 32] = 7;
  }

  /** A JSON-RPC endpoint holding one Squads account: applies memcmp filters to the whole data and returns only the requested slice. */
  const endpoint: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: [string, Record<string, unknown>] };
    const config = params[1] as { dataSlice?: { offset: number; length: number }; filters?: RpcMemcmpFilter[] };
    const slice = (bytes: Uint8Array) => (config.dataSlice ? bytes.subarray(config.dataSlice.offset, config.dataSlice.offset + config.dataSlice.length) : bytes);
    const account = { owner: SQUADS_V4_PROGRAM_ID, executable: false, lamports: 1, space: big.length, data: [Buffer.from(slice(big)).toString("base64"), "base64"] };
    const result =
      method === "getProgramAccounts"
        ? matches(big, config.filters ?? [])
          ? [{ pubkey: PYTH_MULTISIG, account }]
          : []
        : method === "getAccountInfo" && params[0] === PYTH_MULTISIG
          ? { context: { slot: 1 }, value: account }
          : { context: { slot: 1 }, value: null };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  };

  it("reads the matching account whole, so the Squad is found with all its members", async () => {
    expect(big.length).toBeGreaterThan(ACCOUNT_DATA_SLICE);
    const rpc = createSolanaRpc({ url: "https://rpc.test", fetch: endpoint, sleep: async () => {} });
    const found = await findMemberSquads(rpc, "mainnet", member.key, noSleep);
    expect(found.complete).toBe(true);
    expect(found.squads).toMatchObject([{ multisig: PYTH_MULTISIG, memberCount: MEMBERS, permissions: 7 }]);
  });

  it("edit rights read the whole account too: the member list past the slice is there", async () => {
    const rpc = createSolanaRpc({ url: "https://rpc.test", fetch: endpoint, sleep: async () => {} });
    const members = await readSquadMembers(rpc, PYTH_MULTISIG);
    expect(members).toHaveLength(MEMBERS);
    expect(members).toContain(member.key);
  });
});
