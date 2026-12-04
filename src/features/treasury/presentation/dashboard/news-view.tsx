import { Suspense } from "react";

import { cn } from "@/lib/utils";

import type { NewsData } from "../../application/dashboard-tiles";
import type { SolanaNetwork } from "../../domain/solana-account";
import type { TileResult } from "../../domain/tile-result";
import { Pill } from "./tile-header";
import { CoinMark } from "./tile-parts";
import { SKEL } from "./tile-slot";
import { TILE_SPECS } from "./tile-specs";

const CARD = "border border-border bg-card px-4 pt-1 pb-4";

/** The beside-the-timeline column: its heading and line, then the newest headlines for the coins held. Links open the publisher. */
export function NewsAside({ result, network }: { result: Promise<TileResult<NewsData>>; network: SolanaNetwork }) {
  return (
    <aside aria-label="Latest news" className="flex min-w-0 flex-[1_1_300px] flex-col gap-3.5">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold tracking-[-0.01em]">{TILE_SPECS.news.label}</h2>
        <p className="text-[13.5px] text-muted-foreground">{TILE_SPECS.news.description(network)}</p>
      </div>
      <Suspense fallback={<NewsSkeleton />}>
        <ResolvedNews result={result} network={network} />
      </Suspense>
    </aside>
  );
}

async function ResolvedNews({ result, network }: { result: Promise<TileResult<NewsData>>; network: SolanaNetwork }) {
  const r = await result;
  if (r.status !== "ok") {
    return (
      <section data-tile="news" data-state={r.status} role={r.status === "error" ? "alert" : undefined} className={cn(CARD, "py-4 text-[13px] text-muted-foreground")}>
        {r.status === "error" ? `Could not load this. ${r.message}` : r.reason}
      </section>
    );
  }
  if (r.data.items.length === 0) {
    return (
      <section data-tile="news" data-state="empty" className={cn(CARD, "py-4 text-[13px] text-muted-foreground")}>
        No recent news for the biggest coins held.
      </section>
    );
  }
  return (
    <section data-tile="news" data-state="ok" className={cn(CARD, "flex flex-col")}>
      <ul className="flex flex-col">
        {r.data.items.map((n) => (
          <li key={n.url}>
            <a
              href={n.url}
              target="_blank"
              rel="noreferrer noopener"
              title={n.sourceName ? `${n.title} (${n.sourceName})` : n.title}
              className="flex gap-2.5 border-b border-border px-1 py-3 transition-colors hover:bg-raise"
            >
              <CoinMark label={n.symbol} size={22} />
              <span className="flex-1 text-[13.5px] leading-[1.4]">{n.title}</span>
              <span className="font-mono text-[11px] text-dim">{n.age}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="pt-2.5">
        <Pill>{TILE_SPECS.news.source(network)}</Pill>
      </div>
    </section>
  );
}

function NewsSkeleton() {
  return (
    <section data-tile="news" data-state="loading" aria-busy="true" className={cn(CARD, "flex h-[236px] flex-col gap-4 pt-4")}>
      {[0, 1, 2].map((i) => (
        <div key={i} className={cn(SKEL, "h-10 w-full")} />
      ))}
    </section>
  );
}
