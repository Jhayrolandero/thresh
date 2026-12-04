import { CircleAlertIcon } from "lucide-react";
import { Suspense, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { SolanaNetwork } from "../../domain/solana-account";
import type { TileResult } from "../../domain/tile-result";
import { Pill, TileHeader } from "./tile-header";
import { glowStyle } from "./tile-parts";
import { TILE_SPECS, type TileId } from "./tile-specs";

/** One tile's content. The slot adds the frame, the header (unless you bring one) and the source line. */
export type TileView = {
  body: ReactNode;
  /** Control at the right of the default header. */
  action?: ReactNode;
  /** Pills after the source ("our estimate"). */
  badges?: ReactNode;
  /** Data came back but there is nothing to show: the tile says so in its body. */
  empty?: boolean;
  /** Replaces the default header. */
  header?: ReactNode;
  /** The body draws everything itself, padding and source included (use SourceLine for the source). */
  bare?: boolean;
  /** Extra classes on the frame, e.g. a stronger border. */
  frameClass?: string;
  /** The line under the title, when it depends on the data. */
  description?: ReactNode;
  /** The warm or teal colour that glows from the frame's top-right corner. */
  glow?: string;
  /** Corner art placed inside the frame. */
  art?: ReactNode;
};

const FRAME = "relative flex min-w-0 flex-col gap-3.5 overflow-hidden border border-border bg-card p-5 transition-colors hover:border-line-2";
const ENTER = "animate-in fade-in slide-in-from-bottom-1.5 duration-500 ease-out motion-reduce:animate-none";
export const SKEL = "t-shimmer";

type SlotProps<T> = {
  id: TileId;
  network: SolanaNetwork;
  result: Promise<TileResult<T>>;
  view: (data: T) => TileView;
};

/** A tile that streams in: its skeleton shows until its own source has answered. */
export function TileSlot<T>(props: SlotProps<T>) {
  return (
    <Suspense fallback={<TileSkeleton id={props.id} />}>
      <ResolvedTile {...props} />
    </Suspense>
  );
}

async function ResolvedTile<T>({ id, network, result, view }: SlotProps<T>) {
  const resolved = await result;

  if (resolved.status === "ok") {
    const v = view(resolved.data);
    return (
      <section
        data-tile={id}
        data-state={v.empty ? "empty" : "ok"}
        style={glowStyle(v.glow)}
        className={cn(FRAME, ENTER, TILE_SPECS[id].className, v.bare && "gap-0 p-0", v.frameClass)}
      >
        {v.art}
        {v.bare ? (
          v.body
        ) : (
          <>
            {v.header ?? <TileHeader id={id} network={network} action={v.action} description={v.description} />}
            {v.body}
            <SourceLine id={id} network={network}>
              {v.badges}
            </SourceLine>
          </>
        )}
      </section>
    );
  }

  return (
    <section data-tile={id} data-state={resolved.status} className={cn(FRAME, ENTER, TILE_SPECS[id].className)}>
      <TileHeader id={id} description={null} />
      {resolved.status === "error" ? (
        <p role="alert" className="flex items-start gap-2 text-[13px] leading-snug text-muted-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
          <span>
            Could not load this tile. {resolved.message}
          </span>
        </p>
      ) : (
        <p className="text-[13px] leading-snug text-muted-foreground">{resolved.reason}</p>
      )}
    </section>
  );
}

/** "CoinGecko · wallet balances" and any caveat pills; the CoinGecko attribution of the tile. */
export function SourceLine({ id, network, children }: { id: TileId; network: SolanaNetwork; children?: ReactNode }) {
  return (
    <div className="mt-auto flex flex-wrap items-center gap-1.5">
      <Pill>{TILE_SPECS[id].source(network)}</Pill>
      {children}
    </div>
  );
}

/** Same grid space and rough shape as the tile it stands in for. */
export function TileSkeleton({ id }: { id: TileId }) {
  const spec = TILE_SPECS[id];
  const hero = id === "total-value";
  return (
    <section
      data-tile={id}
      data-state="loading"
      aria-busy="true"
      aria-label={`${spec.label}, loading`}
      className={cn(FRAME, spec.className, hero && "justify-end gap-3")}
    >
      {!hero && <TileHeader id={id} description={null} />}
      {hero && <div className={cn(SKEL, "w-full flex-1")} />}
      <SkeletonBody id={id} />
    </section>
  );
}

function SkeletonBody({ id }: { id: TileId }) {
  switch (id) {
    case "total-value":
      return (
        <>
          <div className={cn(SKEL, "h-16 w-3/4")} />
          <div className={cn(SKEL, "h-5 w-40")} />
        </>
      );
    case "value-history":
      return <div className={cn(SKEL, "min-h-24 flex-1")} />;
    case "holdings":
      return (
        <>
          <div className={cn(SKEL, "h-[50px] w-full")} />
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className={cn(SKEL, "h-9")} />
            ))}
          </div>
        </>
      );
    case "news":
      return (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn(SKEL, "h-4 w-full")} />
          ))}
        </div>
      );
    default:
      return (
        <>
          <div className={cn(SKEL, "h-9 w-28")} />
          <div className={cn(SKEL, "h-4 w-full")} />
          <div className={cn(SKEL, "h-4 w-2/3")} />
        </>
      );
  }
}
