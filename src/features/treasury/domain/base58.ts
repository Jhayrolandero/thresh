const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const INDEX = new Map([...ALPHABET].map((char, i) => [char, BigInt(i)]));
// BigInt() calls, not literals: tsconfig targets ES2017.
const ZERO = BigInt(0);
const BASE = BigInt(58);
const BYTE = BigInt(256);

/** Base58 (Bitcoin alphabet), as Solana uses for addresses. Returns null for any character outside the alphabet. */
export function decodeBase58(text: string): Uint8Array | null {
  let value = ZERO;
  for (const char of text) {
    const digit = INDEX.get(char);
    if (digit === undefined) return null;
    value = value * BASE + digit;
  }
  const bytes: number[] = [];
  while (value > ZERO) {
    bytes.unshift(Number(value % BYTE));
    value /= BYTE;
  }
  // Each leading "1" stands for one leading zero byte.
  for (const char of text) {
    if (char !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export function encodeBase58(bytes: Uint8Array): string {
  let value = ZERO;
  for (const byte of bytes) value = value * BYTE + BigInt(byte);
  let text = "";
  while (value > ZERO) {
    text = ALPHABET[Number(value % BASE)] + text;
    value /= BASE;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    text = "1" + text;
  }
  return text;
}
