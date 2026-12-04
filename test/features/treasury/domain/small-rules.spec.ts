import { describe, expect, it } from "vitest";

import { formatAge } from "@/features/treasury/domain/age";
import { pickTrending } from "@/features/treasury/domain/market-today";
import { parseNetwork } from "@/features/treasury/domain/network";
import { latestNews } from "@/features/treasury/domain/news-feed";
import type { NewsItem } from "@/features/treasury/domain/news-item";
import type { TrendingCoin } from "@/features/treasury/domain/trending-coin";

const coin = (id: string, score: number): TrendingCoin => ({
  id,
  name: id,
  symbol: id.slice(0, 3),
  marketCapRank: null,
  thumbUrl: null,
  priceUsd: null,
  priceChange24hPct: null,
  score,
});

describe("parseNetwork", () => {
  it("reads devnet and treats everything else as mainnet", () => {
    expect(parseNetwork("devnet")).toBe("devnet");
    expect(parseNetwork(["devnet", "mainnet"])).toBe("devnet");
    expect(parseNetwork("mainnet")).toBe("mainnet");
    expect(parseNetwork("testnet")).toBe("mainnet");
    expect(parseNetwork(undefined)).toBe("mainnet");
  });
});

describe("formatAge", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  it("reads now, minutes, hours and days", () => {
    expect(formatAge(now - 20_000, now)).toBe("now");
    expect(formatAge(now - 12 * 60_000, now)).toBe("12m");
    expect(formatAge(now - 3 * 3_600_000, now)).toBe("3h");
    expect(formatAge(now - 49 * 3_600_000, now)).toBe("2d");
    expect(formatAge(now + 60_000, now)).toBe("now");
  });
});

describe("pickTrending", () => {
  it("prefers a held coin, even when it ranks lower", () => {
    const pick = pickTrending([coin("bitcoin", 0), coin("bonk", 5)], new Set(["bonk"]));
    expect(pick).toMatchObject({ coinId: "bonk", rank: 6, held: true, symbol: "BON" });
  });
  it("else takes the top of the list", () => {
    expect(pickTrending([coin("b", 3), coin("a", 0)], new Set())).toMatchObject({ coinId: "a", rank: 1, held: false });
    expect(pickTrending([], new Set())).toBeNull();
  });
});

describe("latestNews", () => {
  const item = (url: string, postedAt: string): NewsItem => ({
    title: url,
    url,
    imageUrl: null,
    author: null,
    sourceName: null,
    postedAt,
    relatedCoinIds: [],
  });
  it("merges coins, drops repeated links and keeps the newest", () => {
    const feed = latestNews(
      [
        { symbol: "SOL", items: [item("u1", "2026-12-01T00:00:00Z"), item("u2", "2026-12-03T00:00:00Z")] },
        { symbol: "JTO", items: [item("u2", "2026-12-03T00:00:00Z"), item("u3", "2026-12-02T00:00:00Z")] },
      ],
      2,
    );
    expect(feed.map((n) => [n.url, n.symbol])).toEqual([
      ["u2", "SOL"],
      ["u3", "JTO"],
    ]);
  });
});
