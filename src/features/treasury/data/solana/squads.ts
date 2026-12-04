import { decodeBase58 } from "../../domain/base58";
import { anchorAccountDiscriminator, findProgramAddress } from "./program-address";

/** Squads v4 program, same id on mainnet and devnet (Squads-Protocol/v4 README). */
export const SQUADS_V4_PROGRAM_ID = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";

export const MULTISIG_DISCRIMINATOR = anchorAccountDiscriminator("Multisig");

const encode = (text: string) => new TextEncoder().encode(text);

export type DecodedMultisig = { threshold: number; timeLock: number; memberCount: number; voterCount: number | null };

/** Member permission bits (state/multisig.rs Permission): Initiate 1, Vote 2, Execute 4. */
const VOTE_PERMISSION = 2;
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
  if (!hasMultisigDiscriminator(data) || data.length < 95) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const threshold = view.getUint16(72, true);
  const timeLock = view.getUint32(74, true);
  const rentCollectorTag = data[94];
  if (rentCollectorTag > 1) return null;
  const membersAt = 94 + 1 + (rentCollectorTag === 1 ? 32 : 0) + 1;
  if (data.length < membersAt + 4) return null;
  const memberCount = view.getUint32(membersAt, true);
  return { threshold, timeLock, memberCount, voterCount: countVoters(data, membersAt + 4, memberCount) };
}

function countVoters(data: Uint8Array, firstMemberAt: number, memberCount: number): number | null {
  if (data.length < firstMemberAt + memberCount * MEMBER_SIZE) return null;
  let voters = 0;
  for (let i = 0; i < memberCount; i++) {
    if (data[firstMemberAt + i * MEMBER_SIZE + 32] & VOTE_PERMISSION) voters += 1;
  }
  return voters;
}

/** Vault PDA of a v4 multisig: seeds ["multisig", multisig, "vault", index u8]. */
export function deriveSquadsVault(multisig: string, index = 0): string {
  const key = decodeBase58(multisig);
  if (key?.length !== 32) throw new Error("multisig is not a 32-byte address");
  if (!Number.isInteger(index) || index < 0 || index > 255) throw new RangeError("vault index must be 0-255");
  return findProgramAddress([encode("multisig"), key, encode("vault"), Uint8Array.of(index)], SQUADS_V4_PROGRAM_ID).address;
}
