/**
 * The reason written into the vote as a Memo instruction. Rule text is free
 * form, and the whole create transaction must fit Solana's 1232 bytes, so the
 * memo is held to a byte budget (UTF-8), cut on a character boundary.
 */
export const MAX_MEMO_BYTES = 400;

const ELLIPSIS = "…";
const encoder = new TextEncoder();

export function draftMemo(ruleText: string, now: string, maxBytes = MAX_MEMO_BYTES): string {
  return fitBytes(`Thresh draft: ${oneLine(ruleText)} broke: ${oneLine(now)}`, maxBytes);
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function fitBytes(text: string, maxBytes: number): string {
  if (encoder.encode(text).length <= maxBytes) return text;
  const budget = maxBytes - encoder.encode(ELLIPSIS).length;
  let out = "";
  let used = 0;
  for (const char of text) {
    const size = encoder.encode(char).length;
    if (used + size > budget) break;
    out += char;
    used += size;
  }
  return out.trimEnd() + ELLIPSIS;
}
