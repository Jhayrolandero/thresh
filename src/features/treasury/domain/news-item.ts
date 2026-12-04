export type NewsItem = {
  title: string;
  url: string;
  imageUrl: string | null;
  author: string | null;
  sourceName: string | null;
  /** ISO 8601 UTC. */
  postedAt: string;
  relatedCoinIds: string[];
};
