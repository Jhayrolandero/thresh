/**
 * The reason written into the vote as a Memo instruction. Rule text is free
 * form, and the whole create transaction must fit Solana's 1232 bytes, so the
 * memo is held to a byte budget (UTF-8), cut on a character boundary.
 */
export const MAX_MEMO_BYTES = 400;

const ELLIPSIS = "…";
const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).length;

export function draftMemo(ruleText: string, now: string, maxBytes = MAX_MEMO_BYTES): string {
  return fitBytes(`Thresh draft: ${oneLine(ruleText)} broke: ${oneLine(now)}`, maxBytes);
}

/**
 * The memo of a mainnet vote: the reason, then what the vote does (brief,
 * 2026-12-04): "Thresh draft: <rule> broke: <now>. Sells <amount> <coin> for
 * ~<out> <token> (Jupiter quote <time>)." Only the reason is cut to fit, so
 * the action and quote time always stay whole.
 */
export function swapMemo(ruleText: string, now: string, swap: { sell: string; receive: string; quotedAt: string }, maxBytes = MAX_MEMO_BYTES): string {
  return withTail(ruleText, now, `. Sells ${swap.sell} for ~${swap.receive} (Jupiter quote ${swap.quotedAt}).`, maxBytes);
}

/** A memo-only vote: the reason, then the suggested fix in words (the vote moves nothing). */
export function memoOnlyMemo(ruleText: string, now: string, suggestion: string, maxBytes = MAX_MEMO_BYTES): string {
  return withTail(ruleText, now, `. ${fitBytes(oneLine(suggestion), Math.floor(maxBytes / 2))}`, maxBytes);
}

function withTail(ruleText: string, now: string, tail: string, maxBytes: number): string {
  return `${draftMemo(ruleText, now, Math.max(0, maxBytes - bytes(tail)))}${tail}`;
}

/** Whether a memo Thresh wrote carries a swap (read back from chain, where only the memo says what the vote does). */
export const isSwapMemo = (memo: string) => / Sells .+ \(Jupiter quote [^)]+\)\.$/.test(memo);

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function fitBytes(text: string, maxBytes: number): string {
  if (bytes(text) <= maxBytes) return text;
  const budget = maxBytes - bytes(ELLIPSIS);
  let out = "";
  let used = 0;
  for (const char of text) {
    const size = bytes(char);
    if (used + size > budget) break;
    out += char;
    used += size;
  }
  return out.trimEnd() + ELLIPSIS;
}
