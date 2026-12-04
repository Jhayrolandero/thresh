import { describe, expect, it } from "vitest";

import { SolanaRpcRateLimitError } from "@/features/treasury/data/solana/errors";
import { MEMBER_SLOTS, findMemberSquads, memberKeyOffsets } from "@/features/treasury/data/solana/member-squads";
import type { RpcMemcmpFilter, RpcProgramAccount } from "@/features/treasury/data/solana/solana-rpc";
import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisigState } from "@/features/treasury/data/solana/squads";
import { decodeBase58 } from "@/features/treasury/domain/base58";

import { solanaFixture } from "./fake-rpc";

const PYTH_MULTISIG = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";

/** The recorded Pyth ops multisig account (mainnet, 2026-12-04): real Squads v4 bytes. */
function pythAccount(): Uint8Array {
  const recorded = solanaFixture("account-pyth-multisig") as { response: { result: { value: { data: [string, string] } } } };
  return new Uint8Array(Buffer.from(recorded.response.result.value.data[0], "base64"));
}

/** A getProgramAccounts that applies the memcmp filter to the accounts it holds, like the RPC does. */
function programAccounts(accounts: RpcProgramAccount[], hooks: { before?: (offset: number) => void } = {}) {
  const offsets: number[] = [];
  const rpc = {
    getProgramAccounts: async (programId: string, filters: RpcMemcmpFilter[]) => {
      expect(programId).toBe(SQUADS_V4_PROGRAM_ID);
      const { offset, bytes } = filters[0].memcmp;
      offsets.push(offset);
      hooks.before?.(offset);
      const key = decodeBase58(bytes)!;
      return accounts.filter((a) => key.every((b, i) => a.data[offset + i] === b));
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
});
