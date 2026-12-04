/** A link code works once, for this long (brief: 10 minutes). */
export const LINK_CODE_TTL_MS = 10 * 60 * 1000;

/** The first four characters skip I, O, 0 and 1: the code is read off a screen and typed into Telegram. */
const LETTERS_AND_DIGITS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DIGITS = "0123456789";

/** Random bytes in, so tests can supply a fixed source. */
export type RandomBytes = (length: number) => Uint8Array;

/**
 * A code shaped like the design's "7GK2-4821": four letters or digits, a
 * dash, four digits. Uniform over its alphabets: bytes at or past the
 * largest multiple of the alphabet size are skipped, so no character is
 * likelier than another.
 */
export function generateLinkCode(random: RandomBytes): string {
  return `${pick(LETTERS_AND_DIGITS, 4, random)}-${pick(DIGITS, 4, random)}`;
}

function pick(alphabet: string, length: number, random: RandomBytes): string {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const byte of random(length * 2)) {
      if (byte < limit && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

const CODE_SHAPE = /^[A-Z0-9]{4}-[0-9]{4}$/;

/** What a member typed or pasted, as a code; null when it is not shaped like one. Case and a missing dash are forgiven. */
export function parseLinkCode(text: string | undefined): string | null {
  const raw = (text ?? "").trim().toUpperCase().replace(/^(\w{4})(\d{4})$/, "$1-$2");
  return CODE_SHAPE.test(raw) ? raw : null;
}

/** "Add to a Telegram group": opens Telegram, lets the member pick a group, and sends the code there as /start. */
export function startGroupLink(botUsername: string, code: string): string {
  return `https://t.me/${botUsername}?startgroup=${encodeURIComponent(code)}`;
}

/** The fallback for a bot already in the group. */
export function linkCommand(code: string): string {
  return `/link ${code}`;
}
