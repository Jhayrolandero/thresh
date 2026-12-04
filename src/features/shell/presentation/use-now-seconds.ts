"use client";

import { useSyncExternalStore } from "react";

function subscribe(onTick: () => void) {
  const id = setInterval(onTick, 1000);
  return () => clearInterval(id);
}
const read = () => Math.floor(Date.now() / 1000);

/** The browser's unix time in whole seconds, ticking every second; 0 until the page is in the browser. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, read, () => 0);
}
