import { z } from "zod";

import type { NewsItem } from "../../../domain/news-item";

const newsItemDto = z.object({
  title: z.string(),
  url: z.string(),
  image: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  source_name: z.string().nullable().optional(),
  posted_at: z.string(),
  related_coin_ids: z.array(z.string()).nullable().optional(),
});

export const newsDto = z.array(newsItemDto);

export function toNewsItems(dto: z.infer<typeof newsDto>): NewsItem[] {
  return dto.map((n) => ({
    title: n.title,
    url: n.url,
    imageUrl: n.image ?? null,
    author: n.author ?? null,
    sourceName: n.source_name ?? null,
    postedAt: n.posted_at,
    relatedCoinIds: n.related_coin_ids ?? [],
  }));
}
