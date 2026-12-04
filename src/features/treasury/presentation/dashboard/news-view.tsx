import type { NewsData } from "../../application/dashboard-tiles";
import { Pill } from "./tile-header";
import type { TileView } from "./tile-slot";

/** The newest headlines for the coins held. Links open the publisher. */
export function newsView(data: NewsData): TileView {
  if (data.items.length === 0) {
    return { empty: true, body: <p className="text-[13px] text-muted-foreground">No recent news for the biggest coins held.</p> };
  }
  return {
    body: (
      <ul className="flex flex-col gap-1.5">
        {data.items.map((n) => (
          <li key={n.url} className="flex items-center gap-2.5 py-0.5">
            <Pill>{n.symbol}</Pill>
            <a
              href={n.url}
              target="_blank"
              rel="noreferrer noopener"
              title={n.sourceName ? `${n.title} (${n.sourceName})` : n.title}
              className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-foreground hover:text-primary"
            >
              {n.title}
            </a>
            <span className="font-mono text-[11.5px] text-dim">{n.age}</span>
          </li>
        ))}
      </ul>
    ),
  };
}
