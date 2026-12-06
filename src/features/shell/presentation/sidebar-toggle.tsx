"use client";

import type { ReactNode } from "react";

import { useShellState } from "./shell-state";

/** Shows and hides the sidebar; it sits in the sidebar's heading row, and alone in the rail left when the sidebar is hidden. */
export function SidebarToggle() {
  const { sidebarOpen, toggleSidebar } = useShellState();
  return (
    <button
      type="button"
      onClick={toggleSidebar}
      aria-pressed={sidebarOpen}
      aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
      title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
      className="grid size-7 shrink-0 cursor-pointer place-items-center text-muted-foreground outline-none hover:bg-raise hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="4" width="18" height="16" />
        <path d="M9 4v16" />
      </svg>
    </button>
  );
}

/** Shows its children while the sidebar is open; hidden, a narrow rail keeps the toggle that brings it back. */
export function SidebarSlot({ children }: { children: ReactNode }) {
  const open = useShellState().sidebarOpen;
  return (
    // Side by side with the page (816px = sidebar 256 + page 560, where the row stops wrapping) the column stays put under the 48px
    // top bar (and above the 32px status bar, so it never shifts when that comes into view) and scrolls on its own when taller than the window; stacked, it is an ordinary block.
    <div className="flex shrink-0 min-[816px]:sticky min-[816px]:top-12 min-[816px]:h-[calc(100dvh-5rem)] min-[816px]:self-start min-[816px]:overflow-y-auto">
      {open ? (
        children
      ) : (
        <div className="flex w-12 shrink-0 flex-col items-center border-r border-border py-6">
          <SidebarToggle />
        </div>
      )}
    </div>
  );
}
