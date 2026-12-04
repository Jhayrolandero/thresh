import { createHash } from "node:crypto";

import { decodeBase58, encodeBase58 } from "../../domain/base58";

// Curve25519 field constants. BigInt() calls, not literals: tsconfig targets ES2017.
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const P = TWO ** BigInt(255) - BigInt(19);
/** Edwards d = -121665/121666 mod p. */
const D = BigInt("37095705934669439343138083508754565189542113879843219016388785533085940283555");
/** sqrt(-1) mod p. */
const SQRT_M1 = BigInt("19681161376707505956807079304988542015446066515923890162744021073123829784752");
const SQRT_EXP = (P - BigInt(5)) / BigInt(8);

const PDA_MARKER = new TextEncoder().encode("ProgramDerivedAddress");

function mod(a: bigint): bigint {
  const r = a % P;
  return r >= ZERO ? r : r + P;
}

function pow(base: bigint, exponent: bigint): bigint {
  let result = ONE;
  let b = mod(base);
  let e = exponent;
  while (e > ZERO) {
    if (e & ONE) result = mod(result * b);
    b = mod(b * b);
    e >>= ONE;
  }
  return result;
}

/**
 * True when 32 bytes decode to a point on the ed25519 curve (RFC 8032
 * 5.1.3, strict: y must be below p). Program derived addresses are exactly
 * the hashes that are NOT on the curve. Matches @solana/web3.js isOnCurve.
 */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  const signBit = bytes[31] & 0x80;
  let y = ZERO;
  for (let i = 31; i >= 0; i--) y = (y << BigInt(8)) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  if (y >= P) return false;

  const y2 = mod(y * y);
  const u = mod(y2 - ONE);
  const v = mod(D * y2 + ONE);
  const v3 = mod(v * v * v);
  const v7 = mod(v3 * v3 * v);
  let x = mod(u * v3 * pow(u * v7, SQRT_EXP));
  const vx2 = mod(v * x * x);
  if (vx2 === u) {
    // x is a square root of u/v.
  } else if (vx2 === mod(-u)) {
    x = mod(x * SQRT_M1);
  } else {
    return false;
  }
  return !(x === ZERO && signBit !== 0);
}

function sha256(parts: Uint8Array[]): Uint8Array {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
}

/** Solana's findProgramAddress: the first bump from 255 down whose hash is off the curve. */
export function findProgramAddress(seeds: Uint8Array[], programId: string): { address: string; bump: number } {
  const program = decodeBase58(programId);
  if (program?.length !== 32) throw new Error("program id is not a 32-byte address");
  for (const seed of seeds) if (seed.length > 32) throw new Error("a seed is longer than 32 bytes");

  for (let bump = 255; bump >= 0; bump--) {
    const hash = sha256([...seeds, Uint8Array.of(bump), program, PDA_MARKER]);
    if (!isOnCurve(hash)) return { address: encodeBase58(hash), bump };
  }
  throw new Error("no viable bump for these seeds");
}

/** Anchor's 8-byte account discriminator: sha256("account:<Name>")[0..8]. */
export function anchorAccountDiscriminator(name: string): Uint8Array {
  return sha256([new TextEncoder().encode(`account:${name}`)]).subarray(0, 8);
}
