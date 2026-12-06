import { decodeBase58, encodeBase58 } from "../../domain/base58";
import { anchorAccountDiscriminator, findProgramAddress } from "./program-address";

/** Squads v4 program, same id on mainnet and devnet (Squads-Protocol/v4 README). */
export const SQUADS_V4_PROGRAM_ID = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";

export const MULTISIG_DISCRIMINATOR = anchorAccountDiscriminator("Multisig");

const encode = (text: string) => new TextEncoder().encode(text);

export type DecodedMultisig = { threshold: number; timeLock: number; memberCount: number; voterCount: number | null };

/** Member permission bits (state/multisig.rs Permission): Initiate 1, Vote 2, Execute 4. */
export const SQUADS_PERMISSION = { initiate: 1, vote: 2, execute: 4 } as const;
const VOTE_PERMISSION = SQUADS_PERMISSION.vote;
const MEMBER_SIZE = 33;

export function hasMultisigDiscriminator(data: Uint8Array): boolean {
  return data.length >= 8 && MULTISIG_DISCRIMINATOR.every((byte, i) => data[i] === byte);
}

/**
 * Reads threshold, time lock and member count from a Squads v4 Multisig
 * account (state/multisig.rs): discriminator(8), create_key(32),
 * config_authority(32), threshold u16, time_lock u32, transaction_index u64,
 * stale_transaction_index u64, rent_collector Option<Pubkey>, bump u8,
 * members Vec<Member> (u32 length first; Member = key(32) + permissions
 * mask u8). Returns null when the bytes do not fit that layout. The threshold
 * counts votes, so voters (Vote permission) are the "of N".
 */
export function decodeSquadsMultisig(data: Uint8Array): DecodedMultisig | null {
  const at = membersOffset(data);
  if (at === null) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const threshold = view.getUint16(72, true);
  const timeLock = view.getUint32(74, true);
  const memberCount = view.getUint32(at, true);
  return { threshold, timeLock, memberCount, voterCount: countVoters(data, at + 4, memberCount) };
}

/** Where the members Vec (its u32 length) starts, or null when the bytes do not fit the layout. */
function membersOffset(data: Uint8Array): number | null {
  if (!hasMultisigDiscriminator(data) || data.length < 95) return null;
  const rentCollectorTag = data[94];
  if (rentCollectorTag > 1) return null;
  const at = 94 + 1 + (rentCollectorTag === 1 ? 32 : 0) + 1;
  return data.length < at + 4 ? null : at;
}

export type SquadsMember = { key: string; /** Permission mask: SQUADS_PERMISSION bits. */ permissions: number };

export type DecodedMultisigState = {
  threshold: number;
  /** Index of the latest vault or config transaction; the next one is this + 1. */
  transactionIndex: number;
  /** Transactions at or below this index are stale (a config change happened after them). */
  staleTransactionIndex: number;
  members: SquadsMember[];
  /** Where the rent of closed proposal accounts is refunded (Squads "deposit refunds"); null when the squad has none set. */
  rentCollector: string | null;
};

/**
 * The parts of a Squads v4 Multisig account a proposer needs: every member
 * with its permission mask, the transaction indexes (u64 at 78 and 86,
 * read as numbers: they count transactions, far below 2^53) and the rent
 * collector (Option at 94: tag, then the key). Null when the
 * bytes do not fit the layout or the members list is cut off.
 */
export function decodeSquadsMultisigState(data: Uint8Array): DecodedMultisigState | null {
  const at = membersOffset(data);
  if (at === null) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getUint32(at, true);
  const first = at + 4;
  if (data.length < first + count * MEMBER_SIZE) return null;
  const members = Array.from({ length: count }, (_, i) => {
    const start = first + i * MEMBER_SIZE;
    return { key: encodeBase58(data.subarray(start, start + 32)), permissions: data[start + 32] };
  });
  return {
    threshold: view.getUint16(72, true),
    transactionIndex: Number(view.getBigUint64(78, true)),
    staleTransactionIndex: Number(view.getBigUint64(86, true)),
    members,
    rentCollector: data[94] === 1 ? encodeBase58(data.subarray(95, 127)) : null,
  };
}

function countVoters(data: Uint8Array, firstMemberAt: number, memberCount: number): number | null {
  if (data.length < firstMemberAt + memberCount * MEMBER_SIZE) return null;
  let voters = 0;
  for (let i = 0; i < memberCount; i++) {
    if (data[firstMemberAt + i * MEMBER_SIZE + 32] & VOTE_PERMISSION) voters += 1;
  }
  return voters;
}

/** Proposal PDA of a v4 vault transaction: seeds ["multisig", multisig, "transaction", index u64 LE, "proposal"]. */
export function deriveSquadsProposal(multisig: string, transactionIndex: number): string {
  const key = decodeBase58(multisig);
  if (key?.length !== 32) throw new Error("multisig is not a 32-byte address");
  if (!Number.isSafeInteger(transactionIndex) || transactionIndex < 0) throw new RangeError("transaction index must be a whole number");
  const index = new Uint8Array(8);
  new DataView(index.buffer).setBigUint64(0, BigInt(transactionIndex), true);
  return findProgramAddress([encode("multisig"), key, encode("transaction"), index, encode("proposal")], SQUADS_V4_PROGRAM_ID).address;
}

/** Vault PDA of a v4 multisig: seeds ["multisig", multisig, "vault", index u8]. */
/** Vault indexes Thresh accepts as a multisig's treasury (vault 0 is the usual one). */
export const SQUADS_VAULT_INDEXES = [0, 1, 2, 3] as const;

/**
 * Which of a multisig's vaults (SQUADS_VAULT_INDEXES) the address is, or null. Pure: a PDA can only
 * be derived from its own seeds, so a match proves the link, given the multisig is a real Squads
 * account (checked on chain by readSquadMembers).
 */
export function squadsVaultIndex(multisig: string | null | undefined, vault: string): number | null {
  if (!multisig) return null;
  try {
    return SQUADS_VAULT_INDEXES.find((index) => deriveSquadsVault(multisig, index) === vault) ?? null;
  } catch {
    return null;
  }
}

export function deriveSquadsVault(multisig: string, index = 0): string {
  const key = decodeBase58(multisig);
  if (key?.length !== 32) throw new Error("multisig is not a 32-byte address");
  if (!Number.isInteger(index) || index < 0 || index > 255) throw new RangeError("vault index must be 0-255");
  return findProgramAddress([encode("multisig"), key, encode("vault"), Uint8Array.of(index)], SQUADS_V4_PROGRAM_ID).address;
}
