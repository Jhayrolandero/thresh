import type { SolanaNetwork } from "../../domain/solana-account";
import { encodeBase58 } from "../../domain/base58";
import { SolanaRpcRateLimitError } from "./errors";
import { readSquad } from "./squad-members";
import { MULTISIG_DISCRIMINATOR, SQUADS_PERMISSION, SQUADS_V4_PROGRAM_ID } from "./squads";
import type { DecodedMultisigState } from "./squads";
import type { SolanaRpc } from "./solana-rpc";

/**
 * Finding the Squads a wallet is a member of, from the chain (brief, tested 2026-12-04): one
 * getProgramAccounts per member slot on Squads v4, memcmp on the member key. The members Vec starts
 * at 96 when rent_collector is None and 128 when it is Some (see squads.ts); member i's key sits at
 * base + 4 + 33 * i. Only the first MEMBER_SLOTS slots are searched, and only Multisig accounts
 * (their discriminator is a second filter). getProgramAccounts returns a data slice, so every hit is
 * then read whole (getFullAccountInfo) and decoded: that confirms the wallet really is a member (a
 * memcmp at the other base can match by chance), reads its permissions, and keeps a Squad whose
 * member list runs past the slice. A hit that can't be read whole makes the search incomplete.
 */
export const MEMBER_SLOTS = 10;
const MEMBERS_BASES = [96, 128] as const;
const MEMBER_SIZE = 33;

/** Every slot's offset under both layouts, the first slots first (most Squads are small). */
export function memberKeyOffsets(): number[] {
  return Array.from({ length: MEMBER_SLOTS }, (_, i) => MEMBERS_BASES.map((base) => base + 4 + MEMBER_SIZE * i)).flat();
}

export type MemberSquad = {
  multisig: string;
  network: SolanaNetwork;
  threshold: number;
  /** Members with the Vote permission: the "of N" of "2 of 3". */
  voterCount: number;
  memberCount: number;
  /** The wallet's own permission mask in this Squad. */
  permissions: number;
};

/** `complete` is false when some calls still failed after their retries: the list may then be missing Squads. */
export type MemberSquadSearch = { squads: MemberSquad[]; complete: boolean };

export type MemberSearchOptions = {
  signal?: AbortSignal;
  /** Calls in flight at once per network. Default 2. */
  concurrency?: number;
  /** Extra tries per call after a failure that is not a rate limit (network, timeout). Default 2. */
  retries?: number;
  /** First wait before such a retry; it doubles each time. Default 1000 ms. */
  backoffMs?: number;
  /**
   * Tries per call that may be spent waiting out a rate limit. The public RPC allows about 10
   * getProgramAccounts per 10 s per method (headers seen 2026-12-04: x-ratelimit-method-limit 10,
   * retry-after 10), so a 429 waits rateLimitWaitMs and tries again. Default 8.
   */
  rateLimitRetries?: number;
  /** Default 4000 ms. */
  rateLimitWaitMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

const MULTISIG_FILTER = { memcmp: { offset: 0, bytes: encodeBase58(MULTISIG_DISCRIMINATOR) } };

export async function findMemberSquads(
  rpc: Pick<SolanaRpc, "getProgramAccounts" | "getFullAccountInfo">,
  network: SolanaNetwork,
  member: string,
  options: MemberSearchOptions = {},
): Promise<MemberSquadSearch> {
  const { signal, concurrency = 2, retries = 2, backoffMs = 1000, rateLimitRetries = 8, rateLimitWaitMs = 4000, sleep = abortableSleep } = options;
  const offsets = memberKeyOffsets();
  const hits = new Set<string>();
  const states = new Map<string, DecodedMultisigState | null>();
  let failed = 0;

  /** One call with the retry rules above; false when it still failed. */
  async function withRetries(run: () => Promise<void>): Promise<boolean> {
    let errors = 0;
    let limited = 0;
    while (!signal?.aborted) {
      try {
        await run();
        return true;
      } catch (error) {
        const rateLimited = error instanceof SolanaRpcRateLimitError;
        if (rateLimited ? limited++ >= rateLimitRetries : errors++ >= retries) break;
        await sleep(rateLimited ? rateLimitWaitMs : backoffMs * 2 ** (errors - 1), signal).catch(() => {});
      }
    }
    failed += 1;
    return false;
  }

  const search = (offset: number) =>
    withRetries(async () => {
      const accounts = await rpc.getProgramAccounts(SQUADS_V4_PROGRAM_ID, [MULTISIG_FILTER, { memcmp: { offset, bytes: member } }], signal);
      for (const account of accounts) hits.add(account.pubkey);
    }).then(() => {});
  const readWhole = (multisig: string) =>
    withRetries(async () => {
      states.set(multisig, await readSquad(rpc, multisig, signal));
    }).then(() => {});

  await runLimited(offsets, concurrency, search);
  await runLimited([...hits], concurrency, readWhole);
  const squads = [...states].flatMap(([multisig, state]) => {
    const found = state ? confirmMember(state, member) : null;
    return found ? [{ multisig, network, ...found }] : [];
  });
  return { squads, complete: failed === 0 };
}

/** The member's permissions and the Squad's shape, or null when the decoded members do not include it. */
function confirmMember(state: DecodedMultisigState, member: string): Omit<MemberSquad, "multisig" | "network"> | null {
  const own = state.members.find((m) => m.key === member);
  if (!own) return null;
  return {
    threshold: state.threshold,
    voterCount: state.members.filter((m) => m.permissions & SQUADS_PERMISSION.vote).length,
    memberCount: state.members.length,
    permissions: own.permissions,
  };
}

/** Runs `work` over items with at most `limit` in flight. */
async function runLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await work(item);
    }
  });
  await Promise.all(lanes);
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("aborted"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}
