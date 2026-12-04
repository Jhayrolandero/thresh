"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

type ShellState = {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  /** When the prices on the page were read (epoch ms); null when the page shows none. */
  pricesAsOf: number | null;
  setPricesAsOf: (at: number | null) => void;
};

const ShellContext = createContext<ShellState | null>(null);

/** What the top bar, sidebar and status bar share: whether the sidebar shows, and the price time a page publishes. */
export function ShellStateProvider({ children }: { children: ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pricesAsOf, setPricesAsOf] = useState<number | null>(null);
  const toggleSidebar = useCallback(() => setSidebarOpen((open) => !open), []);
  const value = useMemo(
    () => ({ sidebarOpen, toggleSidebar, pricesAsOf, setPricesAsOf }),
    [sidebarOpen, toggleSidebar, pricesAsOf],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShellState(): ShellState {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShellState needs a ShellStateProvider");
  return value;
}

/** Shows its children only while the sidebar is open (the status bar's Sidebar toggle). */
export function SidebarSlot({ children }: { children: ReactNode }) {
  return useShellState().sidebarOpen ? children : null;
}

/** A page that shows CoinGecko prices tells the status bar when they were read. Renders nothing. */
export function PublishPricesAsOf({ at }: { at: number | null }) {
  const { setPricesAsOf } = useShellState();
  useEffect(() => {
    setPricesAsOf(at);
    return () => setPricesAsOf(null);
  }, [at, setPricesAsOf]);
  return null;
}
