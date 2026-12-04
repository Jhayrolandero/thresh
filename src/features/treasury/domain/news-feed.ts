import type { NewsItem } from "./news-item";

export type CoinNews = { symbol: string; items: NewsItem[] };
export type FeedItem = NewsItem & { symbol: string };

/** News of several coins merged: one entry per link, newest first, the first coin that carried it wins. */
export function latestNews(perCoin: CoinNews[], limit: number): FeedItem[] {
  const byUrl = new Map<string, FeedItem>();
  for (const { symbol, items } of perCoin) {
    for (const item of items) if (!byUrl.has(item.url)) byUrl.set(item.url, { ...item, symbol });
  }
  return [...byUrl.values()].sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt)).slice(0, limit);
}
