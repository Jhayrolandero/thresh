"use client";

import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { DatabaseIcon } from "lucide-react";

import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { useShellState } from "./shell-state";

const CELL = "flex items-center gap-2 px-3.5";

/** Reading the path is a runtime value: it streams in on its own, so the rest of the bar still prerenders. */
function OperatorCell() {
  if (usePathname() !== "/admin") return null;
  return <div className={`${CELL} border-l border-border font-mono text-[11px] text-dim`}>Operator view</div>;
}

/** The bottom bar: how often Thresh checks, the Sidebar toggle, when prices were read, and the CoinGecko credit. */
export function StatusBar({ pace }: { pace: string }) {
  const { sidebarOpen, toggleSidebar, pricesAsOf } = useShellState();
  return (
    <footer className="flex h-8 items-stretch border-t border-border bg-background text-xs text-muted-foreground">
      <div className={`${CELL} border-r border-border`}>
        <span className="t-live size-1.5 rounded-full bg-foreground" aria-hidden />
        Watching · {pace}
      </div>
      <button
        type="button"
        onClick={toggleSidebar}
        aria-pressed={sidebarOpen}
        className={`${CELL} cursor-pointer border-r border-border hover:bg-raise hover:text-foreground`}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
          <rect x="3" y="4" width="18" height="16" />
          <path d="M9 4v16" />
        </svg>
        Sidebar
      </button>
      <div className="flex-1" />
      <Suspense fallback={null}>
        <OperatorCell />
      </Suspense>
      {pricesAsOf !== null && (
        <div className={`${CELL} border-l border-border font-mono text-[11px] text-dim`} data-prices-as-of="">
          Prices as of {new Date(pricesAsOf).toISOString().slice(11, 16)} UTC
        </div>
      )}
      <div className={`${CELL} border-l border-border`}>
        <DatabaseIcon className="size-[13px] shrink-0" strokeWidth={1.75} aria-hidden />
        {COINGECKO_ATTRIBUTION}
      </div>
    </footer>
  );
}
