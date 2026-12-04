import { readFileSync } from "node:fs";

import type { FetchLike } from "@/features/vote-drafts/data/jupiter-client";
import type { LookupTable } from "@/features/vote-drafts/data/squads-chain";

/** The real check Squad on mainnet the Jupiter fixtures were recorded for (test/fixtures/jupiter/README.md). */
export const CHECK_MULTISIG = "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8";
export const CHECK_VAULT = "3AKLyQqJy2vtwPD1gbCXB7bCGxhyYf6k7nCRKPwS3idi";
export const RECORDED_ALT_KEY = "2JZhmntscgVeGirVn7mkHYjjAif3Lih2cXYUzeg6epBg";

export function jupiterFixture(name: string): unknown {
  const url = new URL(`../../fixtures/jupiter/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

export const recordedAlt = () => jupiterFixture(`alt-${RECORDED_ALT_KEY}`) as LookupTable;

/** What the fake answers a quote with: the recorded SOL→USDC quote, the recorded 4.42%-impact quote, or Jupiter's recorded 400. */
export type QuoteAnswer = "ok" | "high_impact" | "error";

/**
 * A fetch serving the recorded Jupiter answers: each quote call takes the next
 * answer (the last one repeats); swap-instructions always gets the recorded
 * instructions for the check vault. With scale, a quote keeps the recorded
 * price but answers for the amount asked (synthetic).
 */
export function fakeJupiter(answers: QuoteAnswer | QuoteAnswer[] = "ok", { scale = false }: { scale?: boolean } = {}) {
  const list = Array.isArray(answers) ? answers : [answers];
  const calls: { url: URL; body: unknown }[] = [];
  let quotes = 0;
  const fetch: FetchLike = async (url, init) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, body: init.body ? JSON.parse(String(init.body)) : null });
    if (parsed.pathname.endsWith("/swap-instructions")) return Response.json(jupiterFixture("swap-instructions-sol-usdc"));
    const answer = list[Math.min(quotes++, list.length - 1)];
    if (answer === "error") {
      const recorded = jupiterFixture("quote-error") as { status: number; body: unknown };
      return Response.json(recorded.body, { status: recorded.status });
    }
    const quote = jupiterFixture(answer === "ok" ? "quote-sol-usdc" : "quote-sol-usdc-high-impact") as Record<string, unknown>;
    if (!scale) return Response.json(quote);
    // Synthetic: the recorded quote's price, scaled to the amount asked for.
    const asked = BigInt(parsed.searchParams.get("amount") ?? "0");
    const at = (field: string) => ((BigInt(String(quote[field])) * asked) / BigInt(String(quote.inAmount))).toString();
    return Response.json({ ...quote, inAmount: asked.toString(), outAmount: at("outAmount"), otherAmountThreshold: at("otherAmountThreshold") });
  };
  return { fetch, calls };
}
